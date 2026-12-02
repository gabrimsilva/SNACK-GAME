import { validateEvent, validateInteractionSettings, validateManualItems, type ServerMessage } from './liveProtocol';

/** Subconjunto do WebSocket do navegador (permite simular nos testes). */
export interface SocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type SocketState = 'idle' | 'connecting' | 'open' | 'retrying' | 'failed';

export interface WsSourceOptions {
  url: string;
  baseDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
  pingMs: number;
  pongTimeoutMs: number;
  socketFactory: (url: string) => SocketLike;
}

export interface WsHandlers {
  onMessage(msg: ServerMessage): void;
  onState(state: SocketState, info: { attempt: number; nextRetryInMs?: number }): void;
}

const OPEN = 1;

/**
 * Canal jogo ← backend. Garante UM socket por vez (ao reabrir, o anterior é
 * desligado e fechado), reconexão com espera progressiva e limite, ping/pong
 * para detectar conexões mortas e validação de tudo que chega.
 * Se o backend não existir, o jogo continua normalmente.
 */
export class WebSocketLiveSource {
  private readonly opts: WsSourceOptions;
  private ws: SocketLike | null = null;
  private handlers: WsHandlers | null = null;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastPong = 0;
  private stopped = true;
  state: SocketState = 'idle';
  /** Diagnóstico/testes. */
  readonly counters = { sockets: 0, invalid: 0 };

  constructor(options: Partial<WsSourceOptions> & { url: string }) {
    this.opts = {
      baseDelayMs: 1000,
      maxDelayMs: 30_000,
      maxAttempts: 30,
      pingMs: 15_000,
      pongTimeoutMs: 10_000,
      socketFactory: (url) => new WebSocket(url) as unknown as SocketLike,
      ...options,
    };
  }

  start(handlers: WsHandlers): void {
    this.handlers = handlers;
    this.stopped = false;
    this.attempts = 0;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    this.clear();
    this.detach();
    this.setState('idle');
  }

  private setState(state: SocketState, nextRetryInMs?: number) {
    this.state = state;
    this.handlers?.onState(state, { attempt: this.attempts, nextRetryInMs });
  }

  private clear() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
  }

  /** Solta e fecha o socket atual (sem disparar reconexão). */
  private detach() {
    const old = this.ws;
    this.ws = null;
    if (!old) return;
    old.onopen = old.onclose = old.onerror = null;
    old.onmessage = null;
    try {
      old.close();
    } catch {
      /* já fechado */
    }
  }

  private open() {
    if (this.stopped) return;
    this.clear();
    this.detach(); // nunca dois sockets
    this.setState('connecting');
    let ws: SocketLike;
    try {
      ws = this.opts.socketFactory(this.opts.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.counters.sockets++;
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.lastPong = Date.now();
      this.setState('open');
      this.pingTimer = setInterval(() => this.ping(), this.opts.pingMs);
    };
    ws.onmessage = (ev) => this.receive(ev.data);
    ws.onerror = () => undefined; // o close em seguida trata a reconexão
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clear();
      this.scheduleRetry();
    };
  }

  private ping() {
    const ws = this.ws;
    if (!ws || ws.readyState !== OPEN) return;
    if (Date.now() - this.lastPong > this.opts.pingMs + this.opts.pongTimeoutMs) {
      // conexão morta: força reabrir
      this.detach();
      this.clear();
      this.scheduleRetry();
      return;
    }
    ws.send('{"kind":"ping"}');
  }

  private scheduleRetry() {
    if (this.stopped) return;
    this.attempts++;
    if (this.attempts > this.opts.maxAttempts) {
      this.setState('failed');
      return;
    }
    const ms = Math.min(this.opts.maxDelayMs, this.opts.baseDelayMs * 2 ** (this.attempts - 1));
    this.setState('retrying', ms);
    this.retryTimer = setTimeout(() => this.open(), ms);
  }

  private receive(data: unknown) {
    if (typeof data !== 'string' || data.length > 256 * 1024) {
      this.counters.invalid++;
      return;
    }
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data) as Record<string, unknown>;
    } catch {
      this.counters.invalid++;
      return;
    }
    switch (msg.kind) {
      case 'pong':
        this.lastPong = Date.now();
        return;
      case 'event': {
        const event = validateEvent(msg.event);
        if (!event) {
          this.counters.invalid++;
          return;
        }
        this.handlers?.onMessage({ kind: 'event', event });
        return;
      }
      case 'settings': {
        const settings = validateInteractionSettings(msg.settings);
        if (settings) this.handlers?.onMessage({ kind: 'settings', settings });
        else this.counters.invalid++;
        return;
      }
      case 'items': {
        const items = validateManualItems(msg.items);
        if (items) this.handlers?.onMessage({ kind: 'items', items });
        else this.counters.invalid++;
        return;
      }
      case 'status':
      case 'log':
        // conteúdo exibido apenas como texto no painel
        this.handlers?.onMessage(msg as unknown as ServerMessage);
        return;
      default:
        this.counters.invalid++;
    }
  }
}
