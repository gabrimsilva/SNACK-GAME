import type { GameCommand } from '../engine/types';
import { GiftEventProcessor, type GiftProcessorOptions } from './GiftEventProcessor';
import type { HighlightQueue } from './HighlightQueue';
import { describeLiveEvent, type LiveEvent } from './liveEvents';
import {
  describeNormalized,
  type ConnectionStatus,
  type GiftCatalogEntry,
  type GiftMapping,
  type HistoryEntry,
  type LiveMode,
  type LiveOrigin,
  type NormalizedLiveEvent,
  type ServerMessage,
} from './liveProtocol';
import type { SupporterTracker } from './supporters';
import { WebSocketLiveSource, type SocketLike, type SocketState } from './WebSocketLiveSource';

export interface LiveControllerDeps {
  dispatch(cmd: GameCommand): void;
  tracker: SupporterTracker;
  highlights: HighlightQueue;
  now?: () => number;
  wsUrl?: string;
  socketFactory?: (url: string) => SocketLike;
  processor?: Partial<GiftProcessorOptions>;
  historySize?: number;
  /** Chamado quando um presente REAL/SIMULADO gera itens (feed da tela). */
  onGift?: (info: { origin: LiveOrigin; displayName: string; giftName: string; units: number; items: number; action: 'APPLE' | 'BOMB' }) => void;
}

const IGNORE_LABEL: Record<string, string> = {
  duplicate: 'duplicado',
  historical: 'histórico da conexão',
  'stale-streak': 'combo desatualizado',
  unmapped: 'presente não mapeado',
  inactive: 'mapeamento inativo',
};

/**
 * Orquestra os dois modos do jogo:
 * - SIMULATION: fonte simulada atual (eventos marcados como SIMULATED, nunca
 *   contabilizados como reais);
 * - TIKTOK_LIVE: eventos REAIS vindos do backend via WebSocket; presentes
 *   passam pelo GiftEventProcessor (idempotente) antes de virar itens.
 * Também mantém histórico, rankings e a fila de destaques. Falhas de conexão
 * nunca afetam o motor: no pior caso, nenhum presente chega.
 */
export class LiveController {
  mode: LiveMode = 'SIMULATION';
  /**
   * Eventos com origem NÃO confirmada (ex.: teste do TikFinity):
   * 'ignore' (padrão) = só registra; 'simulate' = aplica como SIMULADO.
   * Nunca são tratados como REAIS.
   */
  unverifiedPolicy: 'ignore' | 'simulate' = 'ignore';
  status: ConnectionStatus | null = null;
  socketState: SocketState = 'idle';
  catalog: GiftCatalogEntry[] = [];
  mappings: GiftMapping[] = [];
  readonly history: HistoryEntry[] = [];
  readonly processor: GiftEventProcessor;
  private source: WebSocketLiveSource | null = null;
  private listeners = new Set<() => void>();
  private seq = 0;
  private sessionKey = '';
  private readonly now: () => number;

  constructor(private readonly deps: LiveControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.processor = new GiftEventProcessor(() => this.mappings, deps.processor);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  log(origin: HistoryEntry['origin'], kind: string, summary: string, status: HistoryEntry['status']) {
    this.history.unshift({ id: ++this.seq, at: this.now(), origin, kind, summary, status });
    if (this.history.length > (this.deps.historySize ?? 300)) this.history.pop();
    this.changed();
  }

  setMode(mode: LiveMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.deps.tracker.activeOrigin = mode === 'TIKTOK_LIVE' ? 'REAL' : 'SIMULATED';
    this.log('SYSTEM', 'modo', mode === 'TIKTOK_LIVE' ? 'Modo TIKTOK LIVE ativado.' : 'Modo SIMULAÇÃO ativado.', 'info');
  }

  /** Abre o canal com o backend (status sempre; eventos só no modo LIVE). */
  startBackend() {
    if (this.source) return; // nunca dois canais
    const url = this.deps.wsUrl ?? defaultWsUrl();
    this.source = new WebSocketLiveSource({ url, ...(this.deps.socketFactory ? { socketFactory: this.deps.socketFactory } : {}) });
    this.source.start({
      onMessage: (m) => this.handleServer(m),
      onState: (s, info) => {
        const prev = this.socketState;
        this.socketState = s;
        if (s !== prev && (s === 'open' || s === 'failed' || (s === 'retrying' && prev === 'open'))) {
          const text =
            s === 'open'
              ? 'Canal com o servidor aberto.'
              : s === 'failed'
                ? 'Servidor indisponível — o jogo segue sem eventos da LIVE.'
                : `Canal com o servidor caiu; tentando de novo (${info.attempt}).`;
          this.log('SYSTEM', 'servidor', text, s === 'open' ? 'ok' : 'error');
        }
        this.changed();
      },
    });
  }

  stopBackend() {
    this.source?.stop();
    this.source = null;
    this.socketState = 'idle';
    this.changed();
  }

  handleServer(m: ServerMessage) {
    switch (m.kind) {
      case 'status': {
        this.status = m.status;
        // Nova transmissão (sala/horário de conexão): nova sessão de ranking.
        const key = m.status.state === 'CONNECTED' ? `${m.status.roomId ?? ''}|${m.status.connectedAt ?? ''}` : '';
        if (key && key !== this.sessionKey) {
          if (this.sessionKey.split('|')[0] !== (m.status.roomId ?? '')) this.deps.tracker.resetSession('REAL');
          this.sessionKey = key;
          this.processor.startSession(m.status.connectedAt ?? this.now());
        }
        this.changed();
        return;
      }
      case 'catalog':
        this.catalog = Array.isArray(m.gifts) ? m.gifts.slice(0, 1000) : [];
        this.changed();
        return;
      case 'mappings':
        this.mappings = m.mappings;
        this.changed();
        return;
      case 'log':
        this.log('SYSTEM', String(m.entry?.kind ?? 'servidor').slice(0, 30), String(m.entry?.summary ?? '').slice(0, 200), m.entry?.status ?? 'info');
        return;
      case 'event':
        if (this.mode !== 'TIKTOK_LIVE') {
          this.log('REAL', m.event.type, `${describeNormalized(m.event)} — ignorado (modo simulação)`, 'ignored');
          return;
        }
        this.processEvent(m.event);
        return;
      case 'pong':
        return;
    }
  }

  setUnverifiedPolicy(p: 'ignore' | 'simulate') {
    this.unverifiedPolicy = p;
    this.log(
      'SYSTEM',
      'origem',
      p === 'simulate'
        ? 'Eventos de origem não confirmada serão aplicados como SIMULADOS.'
        : 'Eventos de origem não confirmada serão apenas registrados.',
      'info',
    );
  }

  /** Aplica um evento normalizado (REAL no modo LIVE, ou SIMULATED em testes). */
  processEvent(ev: NormalizedLiveEvent) {
    if (ev.unverified) {
      // Nunca vira REAL. Contagem de espectadores pode ser exibida mesmo assim.
      ev = { ...ev, origin: 'SIMULATED' };
      if (this.unverifiedPolicy === 'ignore' && ev.type !== 'viewers') {
        this.log('SIMULATED', ev.type, `${describeNormalized(ev)} — origem não confirmada (teste?); ignorado`, 'ignored');
        return;
      }
    }
    const origin = ev.origin;
    switch (ev.type) {
      case 'gift': {
        const d = this.processor.process(ev, this.now());
        if (d.result === 'applied') {
          this.deps.dispatch(d.command);
          this.deps.tracker.recordGift(origin, ev.user, d.units, d.value);
          this.deps.highlights.push(
            {
              origin,
              userId: ev.user.userId,
              displayName: ev.user.displayName,
              avatarUrl: ev.user.avatarUrl,
              giftId: ev.giftId,
              giftName: d.mapping.giftName ?? ev.giftName,
              giftImageUrl: d.mapping.imageUrl ?? ev.giftImageUrl,
              units: d.units,
              items: d.items,
              action: d.mapping.action,
            },
            this.now(),
          );
          this.deps.onGift?.({
            origin,
            displayName: ev.user.displayName,
            giftName: d.mapping.giftName ?? ev.giftName,
            units: d.units,
            items: d.items,
            action: d.mapping.action,
          });
          const what = d.mapping.action === 'APPLE' ? 'maçãs' : 'bombas';
          this.log(origin, 'presente', `${ev.user.displayName} enviou ${ev.giftName} x${d.units} — +${d.items} ${what}`, 'applied');
        } else if (d.result === 'pending') {
          this.log(origin, 'presente', `${describeNormalized(ev)} — aguardando fim do combo`, 'info');
        } else {
          const status = d.reason === 'duplicate' || d.reason === 'stale-streak' ? 'duplicate' : 'ignored';
          this.log(origin, 'presente', `${describeNormalized(ev)} — ignorado (${IGNORE_LABEL[d.reason]})`, status);
        }
        return;
      }
      case 'like':
        this.deps.tracker.recordLike(origin, ev.user, ev.count);
        this.log(origin, 'curtida', describeNormalized(ev), 'ok');
        return;
      case 'viewers':
        if (this.status) this.status = { ...this.status, viewerCount: ev.viewerCount };
        this.changed();
        return;
      default:
        this.log(origin, ev.type, describeNormalized(ev), 'ok');
    }
  }

  /** Evento da fonte SIMULADA atual (formato antigo), sempre marcado SIMULATED. */
  recordSimulated(event: LiveEvent, commands: GameCommand[]) {
    const items = commands.reduce((n, c) => n + (c.type === 'ADD_APPLES' || c.type === 'ADD_BOMBS' ? c.count : 0), 0);
    if (event.kind === 'gift' && items > 0) {
      const bombs = commands.some((c) => c.type === 'ADD_BOMBS');
      this.deps.highlights.push(
        {
          origin: 'SIMULATED',
          userId: event.userId ?? event.user,
          displayName: event.user,
          avatarUrl: event.avatarUrl,
          giftId: `sim:${event.gift}`,
          giftName: event.gift,
          units: Math.max(1, event.repeat),
          items,
          action: bombs ? 'BOMB' : 'APPLE',
        },
        this.now(),
      );
    }
    this.log('SIMULATED', event.kind, `${event.user} ${describeLiveEvent(event)}`, items > 0 ? 'applied' : 'ok');
  }

  /** Botão "testar" do cadastro: executa a ação do mapeamento como SIMULATED. */
  testMapping(m: GiftMapping) {
    const cmd: GameCommand =
      m.action === 'APPLE'
        ? { type: 'ADD_APPLES', count: m.quantity, source: 'teste' }
        : { type: 'ADD_BOMBS', count: m.quantity, source: 'teste' };
    this.deps.dispatch(cmd);
    this.deps.highlights.push(
      {
        origin: 'SIMULATED',
        userId: 'teste',
        displayName: 'Teste',
        giftId: m.giftId ?? `ref:${m.reference}`,
        giftName: m.giftName ?? m.reference,
        giftImageUrl: m.imageUrl,
        units: 1,
        items: m.quantity,
        action: m.action,
      },
      this.now(),
    );
    this.log('SIMULATED', 'teste', `Teste de "${m.giftName ?? m.reference}" — +${m.quantity} ${m.action === 'APPLE' ? 'maçãs' : 'bombas'}`, 'applied');
  }

  /** Origem que os rankings exibem no modo atual. */
  get rankingOrigin(): LiveOrigin {
    return this.mode === 'TIKTOK_LIVE' ? 'REAL' : 'SIMULATED';
  }
}

function defaultWsUrl(): string {
  if (typeof location === 'undefined') return 'ws://127.0.0.1:8787/live';
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`;
}
