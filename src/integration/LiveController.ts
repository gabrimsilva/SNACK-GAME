import type { GameCommand } from '../engine/types';
import { toNormalized, type LiveEvent } from './liveEvents';
import {
  describeNormalized,
  type ConnectionStatus,
  type HistoryEntry,
  type LiveMode,
  type LiveOrigin,
  type LiveUser,
  type NormalizedLiveEvent,
  type ServerMessage,
} from './liveProtocol';
import type { SupporterTracker } from './supporters';
import { WebSocketLiveSource, type SocketLike, type SocketState } from './WebSocketLiveSource';

export interface LiveControllerDeps {
  dispatch(cmd: GameCommand): void;
  tracker: SupporterTracker;
  now?: () => number;
  wsUrl?: string;
  socketFactory?: (url: string) => SocketLike;
  historySize?: number;
  /** Novo seguidor: agradecimento discreto, sem recompensa. */
  onFollow?: (info: { origin: LiveOrigin; user: LiveUser }) => void;
}

/**
 * Orquestra os dois modos do jogo:
 * - SIMULATION: fonte simulada (eventos SIMULATED, nunca contabilizados como reais);
 * - TIKTOK_LIVE: eventos REAIS vindos do backend via WebSocket.
 *
 * Nenhuma interação altera o jogo (ele roda sozinho):
 * - comentário → apenas registrado no histórico;
 * - presente → apenas registrado no histórico;
 * - seguidor → agradecimento discreto, sem recompensa;
 * - curtidas → apenas contabilizadas; compartilhamento → apenas registrado.
 * Falhas de conexão nunca afetam o motor.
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
  readonly history: HistoryEntry[] = [];
  private source: WebSocketLiveSource | null = null;
  private listeners = new Set<() => void>();
  private seq = 0;
  private simSeq = 0;
  private sessionKey = '';
  private readonly now: () => number;

  constructor(private readonly deps: LiveControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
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
        }
        this.changed();
        return;
      }
      case 'settings':
        return; // comandos do chat removidos: nada a configurar no jogo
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
      case 'items': {
        // Inserção manual do operador (vale nos dois modos).
        const { item, count } = m.items;
        this.deps.dispatch(
          item === 'apple' ? { type: 'ADD_APPLES', count, source: 'operador' } : { type: 'ADD_BOMBS', count, source: 'operador' },
        );
        this.log('SYSTEM', 'manual', `+${count} ${item === 'apple' ? 'maçãs' : 'bombas'} (inserção manual)`, 'applied');
        return;
      }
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
      case 'chat':
        // Comentários não alteram o jogo: apenas registro.
        this.log(origin, 'chat', describeNormalized(ev), 'ok');
        return;
      case 'gift':
        // Presentes não alteram o jogo nem rankings: apenas registro.
        this.log(origin, 'presente', `${describeNormalized(ev)} — sem efeito no jogo`, 'info');
        return;
      case 'like':
        this.deps.tracker.recordLike(origin, ev.user, ev.count);
        this.log(origin, 'curtida', describeNormalized(ev), 'ok');
        return;
      case 'follow':
        this.deps.onFollow?.({ origin, user: ev.user });
        this.log(origin, 'seguidor', `${describeNormalized(ev)} — agradecimento exibido`, 'ok');
        return;
      case 'viewers':
        if (this.status) this.status = { ...this.status, viewerCount: ev.viewerCount };
        this.changed();
        return;
      default:
        this.log(origin, ev.type, describeNormalized(ev), 'ok');
    }
  }

  /** Evento da fonte SIMULADA: mesmas regras dos eventos reais, sempre SIMULATED. */
  recordSimulated(event: LiveEvent) {
    this.processEvent(toNormalized(event, `sim:${++this.simSeq}`, this.now()));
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
