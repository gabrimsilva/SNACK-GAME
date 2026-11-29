import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import type { GiftCatalogEntry, LiveUser, NormalizedLiveEvent } from '../../src/integration/liveProtocol';
import { sanitizeText, sanitizeUrl } from '../../src/integration/liveProtocol';
import type { LiveProvider, ProviderAvailability, ProviderHandlers } from './LiveProvider';

/**
 * Provedor TikFinity (API WebSocket local do TikFinity Desktop).
 *
 * Documentação (https://tikfinity.zerody.one/tiktok/dapi):
 * - endpoint padrão `ws://localhost:21213/`; o app TikFinity Desktop precisa
 *   estar rodando NO MESMO computador;
 * - mensagens `{ "event": <nome>, "data": { … } }`, eventos: chat, gift,
 *   share, follow, like, roomUser, subscribe;
 * - `data` segue o formato de eventos do TikTok-Live-Connector.
 *
 * O TikFinity não documenta um campo que diferencie eventos de TESTE de eventos
 * reais. Por isso um evento só é REAL quando traz os marcadores de um evento de
 * transmissão (msgId, createTime e userId); caso contrário é marcado como
 * `unverified` e nunca é contado como real.
 *
 * Somente leitura: o provedor não envia comandos ao TikFinity.
 */
export const DEFAULT_TIKFINITY_URL = 'ws://localhost:21213/';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const MAX_MESSAGE = 256 * 1024;

/** Aceita apenas ws(s):// em localhost — o TikFinity roda no mesmo computador. */
export function validateTikFinityUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    if (!LOCAL_HOSTS.has(u.hostname)) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export interface TikFinityOptions {
  url: string;
  connectTimeoutMs: number;
  /** Para testes. */
  socketFactory: (url: string) => WebSocket;
}

export class TikFinityProvider implements LiveProvider {
  readonly name = 'TikFinity';
  readonly needsUsername = false;
  readonly silenceIsNormal = true;
  readonly opts: TikFinityOptions;
  private ws: WebSocket | null = null;
  private handlers: ProviderHandlers | null = null;
  /** Presentes realmente observados (o TikFinity não expõe um catálogo). */
  private observed = new Map<string, GiftCatalogEntry>();
  private seq = 0;
  readonly counters = { messages: 0, invalid: 0, unverified: 0 };

  constructor(options: Partial<TikFinityOptions> = {}) {
    this.opts = {
      url: validateTikFinityUrl(options.url ?? DEFAULT_TIKFINITY_URL) ?? DEFAULT_TIKFINITY_URL,
      connectTimeoutMs: 5000,
      socketFactory: (url) => new WebSocket(url, { maxPayload: MAX_MESSAGE }),
      ...options,
    };
  }

  async availability(): Promise<ProviderAvailability> {
    return {
      ok: true,
      note: `Requer o TikFinity Desktop aberto neste computador e conectado à sua LIVE (${this.opts.url}).`,
    };
  }

  connect(_username: string, handlers: ProviderHandlers): Promise<{ roomId?: string; viewerCount?: number }> {
    void this.disconnect();
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = this.opts.socketFactory(this.opts.url);
      } catch (err) {
        reject(new Error(`Endereço do TikFinity inválido: ${(err as Error).message}`));
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        ws.terminate();
        reject(new Error(`TikFinity não respondeu em ${this.opts.url} (o app está aberto?)`));
      }, this.opts.connectTimeoutMs);
      ws.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.handlers = handlers;
        resolve({});
      });
      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          // No Node, "localhost" recusado vira AggregateError (IPv4 + IPv6) com
          // mensagem vazia — o código fica em err.code / err.errors[i].code.
          const e = err as Error & { code?: string; errors?: Array<{ code?: string }> };
          const codes = [e.code, ...(e.errors ?? []).map((x) => x?.code)];
          const refused = codes.includes('ECONNREFUSED') || /ECONNREFUSED/i.test(String(e.message));
          reject(
            new Error(
              refused
                ? `TikFinity não encontrado em ${this.opts.url} — abra o TikFinity Desktop neste computador.`
                : sanitizeText(String((err as Error).message), 200) || 'Falha ao conectar ao TikFinity.',
            ),
          );
          return;
        }
        this.handlers?.onError(new Error(sanitizeText(String((err as Error).message), 200)));
      });
      ws.on('close', () => {
        clearTimeout(timer);
        if (this.ws !== ws) return;
        this.ws = null;
        const h = this.handlers;
        this.handlers = null;
        if (settled) h?.onDisconnected('TikFinity encerrou a conexão');
      });
      ws.on('message', (raw) => this.receive(raw));
    });
  }

  async disconnect(): Promise<void> {
    const ws = this.ws;
    this.ws = null;
    this.handlers = null;
    if (ws) {
      ws.removeAllListeners('close');
      try {
        ws.close();
      } catch {
        /* já fechado */
      }
    }
  }

  async fetchGifts(): Promise<GiftCatalogEntry[]> {
    return [...this.observed.values()];
  }

  // ------------------------------------------------------------ recepção

  /** Processa uma mensagem bruta do TikFinity (exposto para testes). */
  receive(raw: unknown): NormalizedLiveEvent | null {
    const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
    this.counters.messages++;
    if (text.length > MAX_MESSAGE) {
      this.counters.invalid++;
      return null;
    }
    let msg: { event?: unknown; data?: unknown };
    try {
      msg = JSON.parse(text) as { event?: unknown; data?: unknown };
    } catch {
      this.counters.invalid++;
      return null;
    }
    if (!msg || typeof msg.event !== 'string' || !msg.data || typeof msg.data !== 'object') {
      this.counters.invalid++;
      return null;
    }
    let ev: NormalizedLiveEvent | null = null;
    try {
      ev = normalizeTikFinity(msg.event, msg.data as Record<string, unknown>, () => this.seq++);
    } catch {
      ev = null;
    }
    if (!ev) {
      this.counters.invalid++;
      return null;
    }
    if (ev.unverified) this.counters.unverified++;
    if (ev.type === 'gift' && !ev.unverified && ev.giftId) {
      this.observed.set(ev.giftId, {
        giftId: ev.giftId,
        name: ev.giftName,
        imageUrl: ev.giftImageUrl,
        unitValue: ev.unitValue,
      });
    }
    this.handlers?.onEvent(ev);
    return ev;
  }
}

// ------------------------------------------------------------ normalização

function str(v: unknown, max: number): string {
  return v === undefined || v === null ? '' : sanitizeText(String(v), max);
}

function numOrUndef(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

function userOf(d: Record<string, unknown>): LiveUser {
  const username = str(d.uniqueId, 32);
  return {
    userId: str(d.userId, 40) || username || 'desconhecido',
    username: username || 'espectador',
    displayName: str(d.nickname, 40) || username || 'espectador',
    avatarUrl: sanitizeUrl(d.profilePictureUrl),
  };
}

/**
 * Converte `{event, data}` (formato TikTok-Live-Connector) para o protocolo
 * interno. Só usa campos presentes; nada é inventado. Retorna null para
 * eventos desconhecidos ou sem os campos mínimos.
 */
export function normalizeTikFinity(
  event: string,
  d: Record<string, unknown>,
  nextSeq: () => number = () => 0,
): NormalizedLiveEvent | null {
  const msgId = str(d.msgId, 60);
  const createTime = numOrUndef(d.createTime);
  const hasUser = str(d.userId, 40) !== '';
  // Evento de transmissão: identificador da mensagem + horário + usuário.
  const verified = msgId !== '' && createTime !== undefined && createTime > 0 && hasUser;
  const at = verified ? (createTime! < 1e12 ? createTime! * 1000 : createTime!) : Date.now();
  const eventId = verified
    ? `tf:${event}:${msgId}`
    : `tf-unverified:${event}:${createHash('sha1').update(JSON.stringify([d, nextSeq()])).digest('hex').slice(0, 16)}`;
  const base = {
    eventId,
    origin: verified ? ('REAL' as const) : ('SIMULATED' as const),
    at,
    ...(verified ? {} : { unverified: true }),
  };

  switch (event) {
    case 'gift': {
      const giftId = str(d.giftId, 40);
      const repeatCount = numOrUndef(d.repeatCount);
      if (!giftId || repeatCount === undefined || repeatCount < 1) return null;
      const giftType = numOrUndef(d.giftType);
      const streakable = giftType === 1;
      return {
        ...base,
        type: 'gift',
        user: userOf(d),
        giftId,
        giftName: str(d.giftName, 40) || giftId,
        repeatCount: Math.floor(repeatCount),
        // Presentes sem combo terminam no próprio evento.
        repeatEnd: streakable ? d.repeatEnd === true || d.repeatEnd === 1 : true,
        streakable,
        groupId: d.groupId !== undefined ? str(d.groupId, 40) || undefined : undefined,
        unitValue: numOrUndef(d.diamondCount),
        giftImageUrl: sanitizeUrl(d.giftPictureUrl),
      };
    }
    case 'like': {
      const count = numOrUndef(d.likeCount);
      if (count === undefined || count < 1) return null;
      return { ...base, type: 'like', user: userOf(d), count: Math.floor(count), totalLikes: numOrUndef(d.totalLikeCount) };
    }
    case 'chat':
      return { ...base, type: 'chat', user: userOf(d), comment: str(d.comment, 200) };
    case 'follow':
    case 'share':
    case 'subscribe':
      return { ...base, type: event, user: userOf(d) };
    case 'roomUser': {
      const v = numOrUndef(d.viewerCount);
      return v === undefined ? null : { ...base, type: 'viewers', viewerCount: Math.floor(v) };
    }
    default:
      return null;
  }
}
