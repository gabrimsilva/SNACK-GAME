import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { createGame } from '../src/game';
import { LiveController } from '../src/integration/LiveController';
import {
  normalizeUsername,
  sanitizeText,
  sanitizeUrl,
  validateEvent,
  type NormalizedLiveEvent,
  type ServerMessage,
} from '../src/integration/liveProtocol';
import { SupporterTracker } from '../src/integration/supporters';
import { WebSocketLiveSource, type SocketLike } from '../src/integration/WebSocketLiveSource';
import { INSTANT } from './helpers';

let seq = 0;
const at = Date.now();
const MARIA = { userId: 'u1', username: 'maria', displayName: 'Maria', avatarUrl: 'https://cdn.example/m.jpg' };
const JOAO = { userId: 'u2', username: 'joao', displayName: 'João' };
const base = () => ({ eventId: `ev${++seq}`, origin: 'REAL' as const, at });
const gift = (over: Partial<Extract<NormalizedLiveEvent, { type: 'gift' }>> = {}): NormalizedLiveEvent => ({
  type: 'gift',
  ...base(),
  user: MARIA,
  giftId: '5655',
  giftName: 'Rose',
  repeatCount: 1,
  repeatEnd: true,
  streakable: false,
  unitValue: 1,
  ...over,
});
const chat = (comment: string, user: typeof JOAO = MARIA, over: Record<string, unknown> = {}): NormalizedLiveEvent =>
  ({ type: 'chat', ...base(), user, comment, ...over }) as NormalizedLiveEvent;

function setup(engine = createGame({ seed: 3, ...INSTANT, specialEventsEnabled: false }), clock = { t: at }) {
  const tracker = new SupporterTracker();
  const feed: string[] = [];
  const live = new LiveController({
    dispatch: (c) => engine.dispatch(c),
    tracker,
    now: () => clock.t,
    onFollow: ({ user }) => feed.push(`obrigado ${user.displayName}`),
  });
  return { engine, tracker, live, feed, clock };
}

const ev = (event: NormalizedLiveEvent): ServerMessage => ({ kind: 'event', event });
/** Itens pedidos por espectadores (no tabuleiro + na fila). */
const items = (engine: ReturnType<typeof createGame>) => {
  const c = countByOrigin(engine.getState());
  const q = engine.getState().queue;
  return {
    apples: c.giftApples + q.filter((k) => k === 'apple').length,
    bombs: c.giftBombs + q.filter((k) => k === 'bomb').length,
  };
};

describe('modos SIMULAÇÃO × TIKTOK LIVE', () => {
  it('no modo simulação, eventos reais são registrados e ignorados', () => {
    const { live, engine } = setup();
    live.handleServer(ev(chat('!maca')));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(live.history[0]).toMatchObject({ origin: 'REAL', status: 'ignored' });
  });

  it('no modo LIVE: comentários (inclusive !maçã / !bomba) só são registrados, sem efeito no jogo', () => {
    const { live, engine, tracker } = setup();
    live.setMode('TIKTOK_LIVE');
    for (const c of ['!maçã', '!bomba', '!maca', 'que IA top']) live.handleServer(ev(chat(c)));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(live.history[0]).toMatchObject({ origin: 'REAL', kind: 'chat', status: 'ok' });
    expect(tracker.topParticipants(5, 'round', 'REAL')).toEqual([]);
  });

  it('configurações antigas vindas do servidor não reativam comandos', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer({ kind: 'settings', settings: { commandsEnabled: true, applesPerCommand: 7, bombsPerCommand: 3, userCooldownMs: 30_000, maxCommandsPerWindow: 5, windowMs: 10_000 } });
    live.handleServer(ev(chat('!maca')));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
  });
});

describe('sem recompensas por presentes, curtidas, seguidores ou compartilhamentos', () => {
  it('presente (inclusive combo grande e valor alto) não altera o jogo nem rankings', () => {
    const { live, engine, tracker } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ repeatCount: 100, unitValue: 30_000 })));
    live.handleServer(ev(gift({ streakable: true, repeatEnd: false, repeatCount: 10 })));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(tracker.topParticipants(5, 'round', 'REAL')).toEqual([]);
    expect(tracker.topLikes(5, 'round', 'REAL')).toEqual([]);
    expect(live.history[0]).toMatchObject({ kind: 'presente', status: 'info' });
    expect(live.history[0].summary).toMatch(/sem efeito no jogo/);
  });

  it('curtidas são apenas contadas; seguidor recebe agradecimento; compartilhamento só é registrado', () => {
    const { live, engine, tracker, feed } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev({ type: 'like', ...base(), user: JOAO, count: 500 }));
    live.handleServer(ev({ type: 'follow', ...base(), user: JOAO }));
    live.handleServer(ev({ type: 'share', ...base(), user: JOAO }));
    live.handleServer(ev({ type: 'subscribe', ...base(), user: JOAO }));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(tracker.topLikes(5, 'round', 'REAL').map((e) => [e.name, e.likes])).toEqual([['João', 500]]);
    expect(feed).toEqual(['obrigado João']);
  });

  it('simulações seguem as mesmas regras e nunca entram nos rankings reais', () => {
    const { live, tracker, engine } = setup();
    live.recordSimulated({ kind: 'gift', user: 'fake', gift: 'galaxia', repeat: 5 });
    live.recordSimulated({ kind: 'follow', user: 'fake' });
    live.recordSimulated({ kind: 'share', user: 'fake' });
    live.recordSimulated({ kind: 'like', user: 'fake', count: 30 });
    live.recordSimulated({ kind: 'comment', user: 'fake', text: '!maca' });
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(tracker.topLikes(5, 'round', 'REAL')).toEqual([]);
    expect(tracker.topLikes(5, 'round', 'SIMULATED').map((e) => e.name)).toEqual(['fake']);
  });
});

describe('integração com o tabuleiro', () => {
  it('itens manuais do operador entram no tabuleiro (nos dois modos) e ficam no histórico', () => {
    const { live, engine } = setup();
    live.handleServer({ kind: 'items', items: { item: 'apple', count: 30 } });
    live.setMode('TIKTOK_LIVE');
    live.handleServer({ kind: 'items', items: { item: 'bomb', count: 3 } });
    expect(items(engine)).toEqual({ apples: 30, bombs: 3 });
    expect(live.history[0]).toMatchObject({ origin: 'SYSTEM', kind: 'manual', status: 'applied' });
  });

  it('o jogo continua normalmente quando o servidor não existe', () => {
    vi.useFakeTimers();
    const engine = createGame({ seed: 6, ...INSTANT });
    const failing = () => {
      throw new Error('servidor fora do ar');
    };
    const live = new LiveController({
      dispatch: (c) => engine.dispatch(c),
      tracker: new SupporterTracker(),
      wsUrl: 'ws://127.0.0.1:1/live',
      socketFactory: failing,
    });
    live.startBackend();
    for (let i = 0; i < 600; i++) {
      engine.update(1000 / 12);
      vi.advanceTimersByTime(1000 / 12);
    }
    expect(engine.getState().tick).toBeGreaterThan(400);
    expect(['retrying', 'failed']).toContain(live.socketState);
    live.stopBackend();
    vi.useRealTimers();
  });

  it('funciona sem espectadores: 2 minutos sem nenhum evento, a partida segue sozinha', () => {
    const engine = createGame({ seed: 7, ...INSTANT });
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    for (let i = 0; i < 1440; i++) engine.update(1000 / 12);
    expect(engine.getState().tick).toBeGreaterThan(1000);
    expect(live.history.filter((h) => h.origin === 'REAL')).toEqual([]);
  });
});

describe('rankings', () => {
  it('curtidas: rodada × sessão', () => {
    const { live, tracker } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev({ type: 'like', ...base(), user: JOAO, count: 30 }));
    expect(tracker.topLikes().map((e) => [e.name, e.likes])).toEqual([['João', 30]]);
    tracker.resetRound();
    expect(tracker.topLikes()).toEqual([]);
    expect(tracker.topLikes(5, 'session')).toHaveLength(1); // sessão continua
  });
});

describe('canal WebSocket (cliente)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  class FakeSocket implements SocketLike {
    static all: FakeSocket[] = [];
    readyState = 0;
    onopen: SocketLike['onopen'] = null;
    onclose: SocketLike['onclose'] = null;
    onerror: SocketLike['onerror'] = null;
    onmessage: SocketLike['onmessage'] = null;
    sent: string[] = [];
    closed = false;
    constructor() {
      FakeSocket.all.push(this);
    }
    send(d: string) {
      this.sent.push(d);
    }
    close() {
      this.closed = true;
    }
    open() {
      this.readyState = 1;
      this.onopen?.({});
    }
    drop() {
      this.readyState = 3;
      this.onclose?.({});
    }
  }

  it('reconecta com espera progressiva e nunca mantém dois sockets', () => {
    FakeSocket.all = [];
    const src = new WebSocketLiveSource({ url: 'ws://x/live', baseDelayMs: 100, socketFactory: () => new FakeSocket() });
    const states: string[] = [];
    src.start({ onMessage: () => undefined, onState: (s) => states.push(s) });
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop();
    expect(src.state).toBe('retrying');
    vi.advanceTimersByTime(100);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].drop();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.all).toHaveLength(2); // ainda esperando (200 ms)
    vi.advanceTimersByTime(100);
    expect(FakeSocket.all).toHaveLength(3);
    // reabrir manualmente fecha o anterior
    src.start({ onMessage: () => undefined, onState: () => undefined });
    expect(FakeSocket.all[2].closed).toBe(true);
    src.stop();
  });

  it('valida mensagens: evento malformado ou com URL insegura é descartado/limpo', () => {
    FakeSocket.all = [];
    const got: ServerMessage[] = [];
    const src = new WebSocketLiveSource({ url: 'ws://x', socketFactory: () => new FakeSocket() });
    src.start({ onMessage: (m) => got.push(m), onState: () => undefined });
    const s = FakeSocket.all[0];
    s.open();
    s.onmessage?.({ data: 'não é json' });
    s.onmessage?.({ data: JSON.stringify({ kind: 'event', event: { type: 'gift', origin: 'REAL' } }) });
    s.onmessage?.({
      data: JSON.stringify({
        kind: 'event',
        event: { ...gift(), user: { userId: '9', username: 'x‮<script>', displayName: 'Eve', avatarUrl: 'javascript:alert(1)' } },
      }),
    });
    expect(src.counters.invalid).toBe(2);
    const e = (got[0] as Extract<ServerMessage, { kind: 'event' }>).event as Extract<NormalizedLiveEvent, { type: 'gift' }>;
    expect(e.user.avatarUrl).toBeUndefined();
    expect(e.user.username).not.toContain('‮');
    src.stop();
  });
});

describe('sanitização', () => {
  it('textos, URLs e @username', () => {
    expect(sanitizeText('  Ana\u0000​   Maria  ')).toBe('Ana Maria');
    expect(sanitizeText('x'.repeat(500), 10)).toHaveLength(10);
    expect(sanitizeUrl('http://inseguro.com/a.png')).toBeUndefined();
    expect(sanitizeUrl('https://cdn.example/a.png')).toBe('https://cdn.example/a.png');
    expect(normalizeUsername('@maria.live_1')).toBe('maria.live_1');
    expect(normalizeUsername('maria live')).toBeNull();
    expect(validateEvent({ type: 'gift' })).toBeNull();
  });
});
