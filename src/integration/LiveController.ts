import type { GameCommand } from '../engine/types';
import { ChatCommandProcessor, type ChatCommandOptions, type CommandAction, type IgnoreReason } from './ChatCommandProcessor';
import { GiftRewardProcessor, RewardQueue, type BoardLoad } from './GiftRewardProcessor';
import type { HighlightQueue } from './HighlightQueue';
import { toNormalized, type LiveEvent } from './liveEvents';
import {
  DEFAULT_INTERACTIONS,
  describeNormalized,
  type ConnectionStatus,
  type HistoryEntry,
  type InteractionSettings,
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
  highlights: HighlightQueue;
  now?: () => number;
  wsUrl?: string;
  socketFactory?: (url: string) => SocketLike;
  commands?: Partial<ChatCommandOptions>;
  historySize?: number;
  /** Comando gratuito aceito (feed da tela). */
  onCommand?: (info: { origin: LiveOrigin; user: LiveUser; action: CommandAction; items: number }) => void;
  /** Novo seguidor: agradecimento discreto, sem recompensa. */
  onFollow?: (info: { origin: LiveOrigin; user: LiveUser }) => void;
  /** Presente aceito (só com "presentes geram itens" ligado). */
  onGift?: (info: { origin: LiveOrigin; user: LiveUser; giftName: string; units: number; action: 'APPLE' | 'BOMB'; items: number }) => void;
  /** Imagens oficiais já vistas dos presentes configurados (chave → URL https). */
  initialGiftImages?: Record<string, string>;
  onGiftImage?: (key: string, url: string) => void;
}

const IGNORE_LABEL: Record<IgnoreReason, string> = {
  disabled: 'comandos desativados',
  'not-command': 'não é comando',
  duplicate: 'duplicado',
  historical: 'mensagem anterior à conexão',
  cooldown: 'aguarde o intervalo',
  'rate-limit': 'limite de comandos simultâneos',
};

/**
 * Orquestra os dois modos do jogo:
 * - SIMULATION: fonte simulada (eventos SIMULATED, nunca contabilizados como reais);
 * - TIKTOK_LIVE: eventos REAIS vindos do backend via WebSocket.
 *
 * Regras de interação (iguais para todos; o jogo nunca depende delas):
 * - comentário !maçã / !bomba → itens, com intervalo por espectador e limite global;
 * - presente → só registrado; com a chave "presentes geram itens" LIGADA,
 *   vira itens conforme giftRewards.ts, entrando aos poucos pela fila;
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
  readonly commands: ChatCommandProcessor;
  readonly gifts: GiftRewardProcessor;
  /** Fila de inserção dos itens de presentes (ver GIFT_PACING). */
  readonly rewardQueue: RewardQueue;
  /** Imagem oficial de cada presente configurado (chave → URL), quando já vista. */
  readonly giftImages: Record<string, string>;
  private source: WebSocketLiveSource | null = null;
  private listeners = new Set<() => void>();
  private seq = 0;
  private simSeq = 0;
  private sessionKey = '';
  private readonly now: () => number;

  constructor(private readonly deps: LiveControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.commands = new ChatCommandProcessor(DEFAULT_INTERACTIONS, deps.commands);
    this.gifts = new GiftRewardProcessor();
    this.rewardQueue = new RewardQueue();
    this.giftImages = { ...(deps.initialGiftImages ?? {}) };
  }

  /**
   * Avança a fila de inserção (chamado pelo loop do jogo). Só libera itens
   * com a partida em andamento.
   */
  tickRewards(now: number, board: BoardLoad & { playing: boolean }): number {
    if (!board.playing) return 0;
    return this.rewardQueue.tick(now, board, (kind, count, source) =>
      this.deps.dispatch(kind === 'apple' ? { type: 'ADD_APPLES', count, source } : { type: 'ADD_BOMBS', count, source }),
    );
  }

  get settings(): InteractionSettings {
    return this.commands.settings;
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

  /** Configurações das interações (painel / servidor). */
  setSettings(s: InteractionSettings) {
    const wasOn = this.commands.settings.giftRewardsEnabled;
    this.commands.setSettings(s);
    if (wasOn && !s.giftRewardsEnabled) this.rewardQueue.clear(); // desligou: nada pendente entra
    if (wasOn !== s.giftRewardsEnabled) {
      this.log('SYSTEM', 'presentes', s.giftRewardsEnabled ? 'Presentes geram itens: LIGADO.' : 'Presentes geram itens: DESLIGADO.', 'info');
    }
    this.changed();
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
          this.commands.startSession(m.status.connectedAt ?? this.now());
          this.gifts.startSession(m.status.connectedAt ?? this.now());
        }
        this.changed();
        return;
      }
      case 'settings':
        this.setSettings(m.settings);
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
      case 'chat': {
        const d = this.commands.process(ev, this.now());
        if (d.result === 'applied') {
          this.deps.dispatch(d.command);
          this.deps.tracker.recordCommand(origin, ev.user);
          this.deps.highlights.push(
            {
              origin,
              userId: ev.user.userId,
              displayName: ev.user.displayName,
              avatarUrl: ev.user.avatarUrl,
              action: d.action,
              items: d.items,
            },
            this.now(),
          );
          this.deps.onCommand?.({ origin, user: ev.user, action: d.action, items: d.items });
          const what = d.action === 'APPLE' ? 'maçãs' : 'bombas';
          this.log(origin, 'comando', `${describeNormalized(ev)} — +${d.items} ${what}`, 'applied');
        } else if (d.reason === 'not-command') {
          this.log(origin, 'chat', describeNormalized(ev), 'ok');
        } else {
          const wait = d.retryInMs ? ` (${Math.ceil(d.retryInMs / 1000)} s)` : '';
          this.log(
            origin,
            'comando',
            `${describeNormalized(ev)} — ignorado: ${IGNORE_LABEL[d.reason]}${wait}`,
            d.reason === 'duplicate' ? 'duplicate' : 'ignored',
          );
        }
        return;
      }
      case 'gift':
        this.processGift(ev);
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

  private processGift(ev: Extract<NormalizedLiveEvent, { type: 'gift' }>) {
    const origin = ev.origin;
    if (!this.settings.giftRewardsEnabled) {
      this.log(origin, 'presente', `${describeNormalized(ev)} — sem efeito no jogo (presentes desligados)`, 'info');
      return;
    }
    const d = this.gifts.process(ev, this.now());
    if (d.result !== 'applied') {
      const why =
        d.reason === 'unknown'
          ? `presente não configurado: "${ev.giftName}" (id ${ev.giftId}) — inclua em giftRewards.ts`
          : d.reason === 'historical'
            ? 'anterior à conexão'
            : 'duplicado';
      this.log(origin, 'presente', `${describeNormalized(ev)} — ignorado: ${why}`, d.reason === 'unknown' ? 'ignored' : 'duplicate');
      return;
    }
    const { reward, units, items } = d;
    if (ev.giftImageUrl && this.giftImages[reward.key] !== ev.giftImageUrl) {
      this.giftImages[reward.key] = ev.giftImageUrl;
      this.deps.onGiftImage?.(reward.key, ev.giftImageUrl);
    }
    const queued = this.rewardQueue.push(reward.action === 'APPLE' ? 'apple' : 'bomb', items, `gift:${origin}:${ev.user.userId}`);
    this.deps.highlights.push(
      {
        origin,
        userId: ev.user.userId,
        displayName: ev.user.displayName,
        avatarUrl: ev.user.avatarUrl,
        action: reward.action,
        items,
        giftName: reward.label,
        giftImageUrl: this.giftImages[reward.key],
        units,
      },
      this.now(),
    );
    this.deps.onGift?.({ origin, user: ev.user, giftName: reward.label, units, action: reward.action, items });
    const what = reward.action === 'APPLE' ? 'maçãs' : 'bombas';
    const cut = queued < items ? ` (fila cheia: ${items - queued} descartados)` : '';
    this.log(origin, 'presente', `${ev.user.displayName} enviou ${reward.label} x${units} — +${items} ${what} na fila${cut}`, 'applied');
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
