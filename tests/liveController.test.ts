import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { createGame } from '../src/game';
import { HighlightQueue } from '../src/integration/HighlightQueue';
import { LiveController } from '../src/integration/LiveController';
import {
  normalizeUsername,
  sanitizeText,
  sanitizeUrl,
  validateEvent,
  type GiftMapping,
  type NormalizedLiveEvent,
  type ServerMessage,
} from '../src/integration/liveProtocol';
import { SupporterTracker } from '../src/integration/supporters';
import { WebSocketLiveSource, type SocketLike } from '../src/integration/WebSocketLiveSource';
import { INSTANT, mutable } from './helpers';

const MAPPINGS: GiftMapping[] = [
  { reference: 'Rosa', matchNames: [], giftId: '5655', giftName: 'Rose', action: 'APPLE', quantity: 3, active: true, unitValue: 1 },
  { reference: 'Dino', matchNames: [], giftId: '7777', giftName: 'Dinosaur', action: 'BOMB', quantity: 30, active: true, unitValue: 10 },
];

let seq = 0;
const gift = (over: Partial<Extract<NormalizedLiveEvent, { type: 'gift' }>> = {}): NormalizedLiveEvent => ({
  type: 'gift',
  eventId: `ev${++seq}`,
  origin: 'REAL',
  at: Date.now(),
  user: { userId: 'u1', username: 'maria', displayName: 'Maria', avatarUrl: 'https://cdn.example/m.jpg' },
  giftId: '5655',
  giftName: 'Rose',
  repeatCount: 1,
  repeatEnd: true,
  streakable: false,
  ...over,
});

function setup(engine = createGame({ seed: 3, ...INSTANT, specialEventsEnabled: false })) {
  const tracker = new SupporterTracker();
  const highlights = new HighlightQueue(1000);
  const live = new LiveController({ dispatch: (c) => engine.dispatch(c), tracker, highlights });
  live.handleServer({ kind: 'mappings', mappings: MAPPINGS });
  return { engine, tracker, highlights, live };
}

const ev = (event: NormalizedLiveEvent): ServerMessage => ({ kind: 'event', event });

describe('modos SIMULAÇÃO × TIKTOK LIVE', () => {
  it('no modo simulação, eventos reais são registrados e ignorados', () => {
    const { live, engine } = setup();
    const before = countByOrigin(engine.getState()).giftApples;
    live.handleServer(ev(gift()));
    expect(countByOrigin(engine.getState()).giftApples).toBe(before);
    expect(live.history[0]).toMatchObject({ origin: 'REAL', status: 'ignored' });
  });

  it('no modo LIVE, um presente real vira maçãs GIFT (10 rosas = 30 maçãs)', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ repeatCount: 10 })));
    expect(countByOrigin(engine.getState()).giftApples).toBe(30);
    expect(live.history[0]).toMatchObject({ origin: 'REAL', status: 'applied' });
  });

  it('presente de bomba gera bombas GIFT', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ giftId: '7777', giftName: 'Dinosaur' })));
    expect(countByOrigin(engine.getState()).giftBombs).toBe(30);
  });

  it('duplicados (mesmo id) não geram itens de novo e aparecem no histórico', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    const g = gift({ eventId: 'mesmo' });
    live.handleServer(ev(g));
    live.handleServer(ev(g));
    expect(countByOrigin(engine.getState()).giftApples).toBe(3);
    expect(live.history[0]).toMatchObject({ status: 'duplicate' });
  });

  it('simulações nunca entram nos rankings reais', () => {
    const { live, tracker } = setup();
    live.recordSimulated({ kind: 'gift', user: 'fake', gift: 'rosa', repeat: 1 }, [{ type: 'ADD_APPLES', count: 3 }]);
    tracker.record({ kind: 'gift', user: 'fake', gift: 'rosa', repeat: 1 }, 'SIMULATED');
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift()));
    expect(tracker.topSupporters(5, 'round', 'REAL').map((e) => e.name)).toEqual(['Maria']);
    expect(tracker.topSupporters(5, 'round', 'SIMULATED').map((e) => e.name)).toEqual(['fake']);
    expect(live.history.find((h) => h.origin === 'SIMULATED')).toBeDefined();
  });
});

describe('integração com o tabuleiro', () => {
  it('presentes acima de 70% de ocupação: maçãs GIFT sem limite; natural continua 1', () => {
    const engine = createGame({ seed: 4, ...INSTANT, specialEventsEnabled: false });
    const s = mutable(engine);
    s.snake = buildHamiltonianCycle(engine.grid)!.order.slice(0, 300).reverse();
    s.prevHead = s.snake[0];
    s.apples.clear();
    s.appleOrigin.clear();
    s.bombs.clear();
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ repeatCount: 20 }))); // 60 maçãs
    engine.step(engine.grid.direction(s.snake[0], buildHamiltonianCycle(engine.grid)!.order[300]));
    const c = countByOrigin(engine.getState());
    expect(c.giftApples + engine.getState().queue.length).toBeGreaterThanOrEqual(59);
    expect(c.naturalApples).toBeLessThanOrEqual(1);
  });

  it('eventos especiais seguem funcionando junto com presentes', () => {
    const engine = createGame({ seed: 5, ...INSTANT });
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    engine.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    live.handleServer(ev(gift({ repeatCount: 5 })));
    expect(engine.getState().special?.kind).toBe('GOLDEN_APPLE');
    expect(countByOrigin(engine.getState()).giftApples).toBe(15);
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
      highlights: new HighlightQueue(),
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
});

describe('rankings e destaques', () => {
  it('TOP SUPPORTERS por valor informado; TOP LIKES por curtidas; rodada × sessão', () => {
    const { live, tracker } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ giftId: '7777', giftName: 'Dinosaur', unitValue: 10 }))); // Maria: 10
    live.handleServer(
      ev(gift({ user: { userId: 'u2', username: 'joao', displayName: 'João' }, repeatCount: 5, unitValue: 1 })), // João: 5
    );
    live.handleServer(ev({ type: 'like', eventId: 'l1', origin: 'REAL', at: Date.now(), user: { userId: 'u2', username: 'joao', displayName: 'João' }, count: 30 }));
    expect(tracker.topSupporters().map((e) => [e.name, e.coins, e.gifts])).toEqual([
      ['Maria', 10, 1],
      ['João', 5, 5],
    ]);
    expect(tracker.topLikes().map((e) => [e.name, e.likes])).toEqual([['João', 30]]);
    tracker.resetRound();
    expect(tracker.topSupporters()).toEqual([]);
    expect(tracker.topSupporters(5, 'session')).toHaveLength(2); // sessão continua
  });

  it('destaque do espectador: foto, nome, presente, quantidade e itens', () => {
    const { live, highlights } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ repeatCount: 2 })));
    expect(highlights.current(Date.now())).toMatchObject({
      displayName: 'Maria',
      avatarUrl: 'https://cdn.example/m.jpg',
      giftName: 'Rose',
      units: 2,
      items: 6,
      action: 'APPLE',
    });
  });

  it('fila visual: um destaque por vez, combos somados, sem sobreposição', () => {
    const q = new HighlightQueue(1000);
    const base = { origin: 'REAL' as const, giftName: 'Rose', action: 'APPLE' as const };
    q.push({ ...base, userId: 'a', displayName: 'A', giftId: '1', units: 1, items: 3 }, 0);
    q.push({ ...base, userId: 'b', displayName: 'B', giftId: '1', units: 1, items: 3 }, 0);
    q.push({ ...base, userId: 'b', displayName: 'B', giftId: '1', units: 2, items: 6 }, 0); // soma com o de B
    expect(q.current(0)?.displayName).toBe('A');
    expect(q.current(500)?.displayName).toBe('A');
    const b = q.current(1000);
    expect(b).toMatchObject({ displayName: 'B', units: 3, items: 9 });
    expect(q.current(2000)).toBeNull();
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
