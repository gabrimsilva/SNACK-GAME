import { createHash } from 'node:crypto';
import type { GiftCatalogEntry, LiveUser, NormalizedLiveEvent } from '../../src/integration/liveProtocol';
import { sanitizeText, sanitizeUrl } from '../../src/integration/liveProtocol';
import { StreamOfflineError, type LiveProvider, type ProviderAvailability, type ProviderHandlers } from './LiveProvider';

/**
 * Adaptador OPCIONAL para a biblioteca `tiktok-live-connector` (não oficial).
 *
 * ⚠ A biblioteca NÃO é instalada pelo projeto. Antes de instalar, avalie:
 * - licença AGPL-3.0-only;
 * - não é uma API oficial: lê o protocolo interno de LIVE e usa um serviço de
 *   assinatura de terceiros — isso pode conflitar com os Termos do TikTok;
 * - pode parar de funcionar a qualquer mudança da plataforma.
 * Para habilitar: `npm install tiktok-live-connector` e LIVE_PROVIDER=connector.
 *
 * Os formatos de dados abaixo seguem a documentação pública da biblioteca e são
 * lidos de forma defensiva; NÃO foram validados contra uma transmissão real.
 */
export class ConnectorProvider implements LiveProvider {
  readonly name = 'tiktok-live-connector';
  private conn: { disconnect?: () => unknown; on: (e: string, cb: (d: unknown) => void) => unknown } | null = null;
  private roomId: string | undefined;
  private mod: Record<string, unknown> | null = null;
  private seq = 0;

  constructor(private readonly opts: { signApiKey?: string } = {}) {}

  private async load(): Promise<Record<string, unknown> | null> {
    if (this.mod) return this.mod;
    try {
      // Import dinâmico: o pacote é opcional e pode não estar instalado.
      const name = 'tiktok-live-connector';
      this.mod = (await import(/* @vite-ignore */ name)) as Record<string, unknown>;
      return this.mod;
    } catch {
      return null;
    }
  }

  async availability(): Promise<ProviderAvailability> {
    const mod = await this.load();
    if (!mod) {
      return {
        ok: false,
        note:
          'Biblioteca tiktok-live-connector não instalada (opcional, não oficial, AGPL-3.0). ' +
          'Veja docs/TIKTOK_LIVE.md antes de instalar.',
      };
    }
    return { ok: true, note: 'Conector não oficial — use por sua conta e risco, conforme os termos da plataforma.' };
  }

  async connect(username: string, h: ProviderHandlers) {
    const mod = await this.load();
    if (!mod) throw new Error('tiktok-live-connector não instalado.');
    const Ctor = (mod.TikTokLiveConnection ?? mod.WebcastPushConnection) as
      | (new (u: string, o: Record<string, unknown>) => NonNullable<ConnectorProvider['conn']> & { connect: () => Promise<unknown> })
      | undefined;
    if (!Ctor) throw new Error('Versão do tiktok-live-connector não suportada.');
    const conn = new Ctor(username, {
      // Não processar o histórico enviado na conexão inicial.
      processInitialData: false,
      enableExtendedGiftInfo: true,
      ...(this.opts.signApiKey ? { signApiKey: this.opts.signApiKey } : {}),
    });
    this.conn = conn;
    this.bind(conn, h);
    let state: Record<string, unknown>;
    try {
      state = ((await conn.connect()) ?? {}) as Record<string, unknown>;
    } catch (err) {
      this.conn = null;
      const msg = String((err as Error)?.message ?? err);
      if (/offline|not.*live|LIVE has ended|user_not_found|isn'?t online/i.test(msg)) throw new StreamOfflineError();
      throw new Error(sanitizeText(msg, 200) || 'Falha ao conectar.');
    }
    this.roomId = state.roomId ? String(state.roomId) : undefined;
    const info = state.roomInfo as Record<string, unknown> | undefined;
    const viewers = Number((info?.user_count ?? info?.userCount) as number);
    return { roomId: this.roomId, viewerCount: Number.isFinite(viewers) ? viewers : undefined };
  }

  async disconnect() {
    try {
      await this.conn?.disconnect?.();
    } finally {
      this.conn = null;
    }
  }

  async fetchGifts(): Promise<GiftCatalogEntry[]> {
    const c = this.conn as unknown as { fetchAvailableGifts?: () => Promise<unknown[]>; getAvailableGifts?: () => Promise<unknown[]> } | null;
    const list = (await (c?.fetchAvailableGifts?.() ?? c?.getAvailableGifts?.())) ?? [];
    const out: GiftCatalogEntry[] = [];
    for (const g of list as Array<Record<string, unknown>>) {
      const id = g.id ?? g.giftId;
      if (id === undefined) continue;
      const img = (g.image as Record<string, unknown> | undefined)?.url_list as string[] | undefined;
      out.push({
        giftId: String(id),
        name: sanitizeText(g.name, 40) || String(id),
        imageUrl: sanitizeUrl(img?.[0] ?? (g.icon as Record<string, unknown> | undefined)?.url_list),
        unitValue: Number.isFinite(Number(g.diamond_count)) ? Number(g.diamond_count) : undefined,
        available: g.disable === undefined ? undefined : !g.disable,
      });
    }
    return out;
  }

  // ---------------------------------------------------------- normalização

  private user(d: Record<string, unknown>): LiveUser {
    const u = (d.user ?? d) as Record<string, unknown>;
    const pic = (u.profilePicture ?? u.profilePictureUrl) as Record<string, unknown> | string | undefined;
    const urls = typeof pic === 'string' ? [pic] : ((pic?.urls ?? pic?.url) as string[] | undefined);
    return {
      userId: String(u.userId ?? u.id ?? u.uniqueId ?? 'desconhecido'),
      username: sanitizeText(u.uniqueId ?? u.username, 32) || 'espectador',
      displayName: sanitizeText(u.nickname ?? u.uniqueId, 40) || 'espectador',
      avatarUrl: sanitizeUrl(Array.isArray(urls) ? urls[0] : undefined),
    };
  }

  /** Id do evento: msgId do provedor ou hash estável dos campos. */
  private eventId(kind: string, d: Record<string, unknown>): string {
    const common = d.common as Record<string, unknown> | undefined;
    const msgId = d.msgId ?? common?.msgId;
    if (msgId !== undefined) return `${kind}:${String(msgId)}`;
    const raw = JSON.stringify([kind, d.userId, d.giftId, d.repeatCount, d.repeatEnd, d.createTime, this.seq++]);
    return `${kind}:h${createHash('sha1').update(raw).digest('hex').slice(0, 16)}`;
  }

  private at(d: Record<string, unknown>): number {
    const common = d.common as Record<string, unknown> | undefined;
    const t = Number(d.createTime ?? common?.createTime);
    if (!Number.isFinite(t) || t <= 0) return Date.now();
    return t < 1e12 ? t * 1000 : t; // segundos → ms
  }

  private bind(conn: NonNullable<ConnectorProvider['conn']>, h: ProviderHandlers) {
    const base = (kind: string, d: Record<string, unknown>) => ({
      eventId: this.eventId(kind, d),
      origin: 'REAL' as const,
      at: this.at(d),
      roomId: this.roomId,
    });
    const on = (name: string, fn: (d: Record<string, unknown>) => NormalizedLiveEvent | null) =>
      conn.on(name, (d) => {
        try {
          const ev = fn((d ?? {}) as Record<string, unknown>);
          if (ev) h.onEvent(ev);
        } catch (err) {
          h.onError(err as Error);
        }
      });
    on('gift', (d) => {
      const details = (d.giftDetails ?? d.extendedGiftInfo ?? {}) as Record<string, unknown>;
      const giftType = Number(details.giftType ?? d.giftType);
      return {
        ...base('gift', d),
        type: 'gift',
        user: this.user(d),
        giftId: String(d.giftId ?? details.id ?? ''),
        giftName: sanitizeText(details.giftName ?? details.name ?? d.giftName, 40),
        repeatCount: Math.max(1, Number(d.repeatCount ?? 1)),
        repeatEnd: d.repeatEnd === true || d.repeatEnd === 1 || giftType !== 1,
        streakable: giftType === 1,
        groupId: d.groupId ? String(d.groupId) : undefined,
        unitValue: Number.isFinite(Number(details.diamondCount)) ? Number(details.diamondCount) : undefined,
        giftImageUrl: sanitizeUrl(d.giftPictureUrl),
      };
    });
    on('like', (d) => ({
      ...base('like', d),
      type: 'like',
      user: this.user(d),
      count: Math.max(1, Number(d.likeCount ?? d.count ?? 1)),
      totalLikes: Number.isFinite(Number(d.totalLikeCount)) ? Number(d.totalLikeCount) : undefined,
    }));
    on('chat', (d) => ({ ...base('chat', d), type: 'chat', user: this.user(d), comment: sanitizeText(d.comment, 200) }));
    on('member', (d) => ({ ...base('member', d), type: 'member', user: this.user(d) }));
    on('follow', (d) => ({ ...base('follow', d), type: 'follow', user: this.user(d) }));
    on('share', (d) => ({ ...base('share', d), type: 'share', user: this.user(d) }));
    on('roomUser', (d) => {
      const v = Number(d.viewerCount ?? d.totalUser);
      return Number.isFinite(v) ? { ...base('viewers', d), type: 'viewers', viewerCount: v } : null;
    });
    conn.on('streamEnd', () => h.onStreamEnd());
    conn.on('disconnected', () => h.onDisconnected('conexão encerrada pelo provedor'));
    conn.on('error', (e) => h.onError(new Error(sanitizeText(String((e as Error)?.message ?? e), 200))));
  }
}
