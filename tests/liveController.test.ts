import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { createGame } from '../src/game';
import { HighlightQueue } from '../src/integration/HighlightQueue';
import { LiveController } from '../src/integration/LiveController';
import {
  DEFAULT_INTERACTIONS,
  normalizeUsername,
  sanitizeText,
  sanitizeUrl,
  validateEvent,
  type NormalizedLiveEvent,
  type ServerMessage,
} from '../src/integration/liveProtocol';
import { SupporterTracker } from '../src/integration/supporters';
import { WebSocketLiveSource, type SocketLike } from '../src/integration/WebSocketLiveSource';
import { INSTANT, mutable } from './helpers';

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
  const highlights = new HighlightQueue(1000);
  const feed: string[] = [];
  const live = new LiveController({
    dispatch: (c) => engine.dispatch(c),
    tracker,
    highlights,
    now: () => clock.t,
    onCommand: ({ user, items }) => feed.push(`${user.displayName} +${items}`),
    onFollow: ({ user }) => feed.push(`obrigado ${user.displayName}`),
  });
  return { engine, tracker, highlights, live, feed, clock };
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
const user = (u: string) => ({ userId: u, username: u, displayName: u });

describe('modos SIMULAÇÃO × TIKTOK LIVE', () => {
  it('no modo simulação, eventos reais são registrados e ignorados', () => {
    const { live, engine } = setup();
    live.handleServer(ev(chat('!maca')));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(live.history[0]).toMatchObject({ origin: 'REAL', status: 'ignored' });
  });

  it('no modo LIVE: !maçã → 3 maçãs e !bomba → 3 bombas', () => {
    const { live, engine, feed } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('!maçã')));
    live.handleServer(ev(chat('!bomba', JOAO)));
    expect(items(engine)).toEqual({ apples: 3, bombs: 3 });
    expect(live.history[0]).toMatchObject({ origin: 'REAL', status: 'applied', kind: 'comando' });
    expect(feed).toEqual(['Maria +3', 'João +3']);
  });

  it('comentário comum é registrado sem efeito', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('que IA top')));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(live.history[0]).toMatchObject({ kind: 'chat', status: 'ok' });
  });

  it('spam: o mesmo espectador só usa um comando a cada 30 s', () => {
    const { live, engine, clock } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('!maca')));
    clock.t += 5_000;
    live.handleServer(ev(chat('!maca')));
    live.handleServer(ev(chat('!bomba')));
    expect(items(engine)).toEqual({ apples: 3, bombs: 0 });
    expect(live.history[0].summary).toMatch(/aguarde o intervalo \(25 s\)/);
    clock.t += 25_000;
    live.handleServer(ev(chat('!bomba')));
    expect(items(engine)).toEqual({ apples: 3, bombs: 3 });
  });

  it('duplicados (mesmo id) não geram itens de novo e aparecem no histórico', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    const c = chat('!maca', MARIA, { eventId: 'mesmo' });
    live.handleServer(ev(c));
    live.handleServer(ev(c));
    expect(items(engine).apples).toBe(3);
    expect(live.history[0]).toMatchObject({ status: 'duplicate' });
  });

  it('configurações recebidas do servidor mudam as quantidades e podem desativar os comandos', () => {
    const { live, engine } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer({ kind: 'settings', settings: { ...DEFAULT_INTERACTIONS, applesPerCommand: 7 } });
    live.handleServer(ev(chat('!maca')));
    expect(items(engine).apples).toBe(7);
    live.handleServer({ kind: 'settings', settings: { ...DEFAULT_INTERACTIONS, commandsEnabled: false } });
    live.handleServer(ev(chat('!maca', JOAO)));
    expect(items(engine).apples).toBe(7);
    expect(live.history[0].summary).toMatch(/comandos desativados/);
  });
});

describe('sem recompensas por presentes, curtidas, seguidores ou compartilhamentos', () => {
  it('presente (inclusive combo grande e valor alto) não altera o jogo, rankings nem destaques', () => {
    const { live, engine, tracker, highlights } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(gift({ repeatCount: 100, unitValue: 30_000 })));
    live.handleServer(ev(gift({ streakable: true, repeatEnd: false, repeatCount: 10 })));
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    expect(tracker.topParticipants(5, 'round', 'REAL')).toEqual([]);
    expect(tracker.topLikes(5, 'round', 'REAL')).toEqual([]);
    expect(highlights.current(at)).toBeNull();
    expect(live.history[0]).toMatchObject({ kind: 'presente', status: 'info' });
    expect(live.history[0].summary).toMatch(/sem efeito no jogo/);
  });

  it('quem envia presente segue exatamente as mesmas regras de quem não envia', () => {
    const a = setup();
    const b = setup();
    for (const x of [a, b]) x.live.setMode('TIKTOK_LIVE');
    a.live.handleServer(ev(gift({ repeatCount: 50 }))); // Maria enviou presentes só em "a"
    for (const x of [a, b]) {
      x.live.handleServer(ev(chat('!maca')));
      x.live.handleServer(ev(chat('!maca'))); // em seguida: o intervalo vale igual
    }
    expect(items(a.engine)).toEqual(items(b.engine));
    expect(a.tracker.topParticipants(5, 'round', 'REAL')).toEqual(b.tracker.topParticipants(5, 'round', 'REAL'));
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
    expect(items(engine)).toEqual({ apples: 0, bombs: 0 });
    live.recordSimulated({ kind: 'comment', user: 'fake', text: '!maca' });
    expect(items(engine).apples).toBe(3);
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('!bomba')));
    expect(tracker.topParticipants(5, 'round', 'REAL').map((e) => e.name)).toEqual(['Maria']);
    expect(tracker.topParticipants(5, 'round', 'SIMULATED').map((e) => e.name)).toEqual(['fake']);
  });
});

describe('integração com o tabuleiro', () => {
  it('comandos acima de 70% de ocupação: maçãs dos espectadores sem limite; natural continua 1', () => {
    const engine = createGame({ seed: 4, ...INSTANT, specialEventsEnabled: false });
    const s = mutable(engine);
    s.snake = buildHamiltonianCycle(engine.grid)!.order.slice(0, 300).reverse();
    s.prevHead = s.snake[0];
    s.apples.clear();
    s.appleOrigin.clear();
    s.bombs.clear();
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    for (const u of ['a', 'b', 'c', 'd', 'e']) live.handleServer(ev(chat('!maca', user(u))));
    engine.step(engine.grid.direction(s.snake[0], buildHamiltonianCycle(engine.grid)!.order[300]));
    const c = countByOrigin(engine.getState());
    expect(c.giftApples + engine.getState().queue.length).toBeGreaterThanOrEqual(14);
    expect(c.naturalApples).toBeLessThanOrEqual(1);
  });

  it('eventos especiais seguem funcionando junto com os comandos', () => {
    const engine = createGame({ seed: 5, ...INSTANT });
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    engine.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    live.handleServer(ev(chat('!maca')));
    expect(engine.getState().special?.kind).toBe('GOLDEN_APPLE');
    expect(items(engine).apples).toBe(3);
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

  it('funciona sem espectadores: 2 minutos sem nenhum evento, a partida segue sozinha', () => {
    const engine = createGame({ seed: 7, ...INSTANT });
    const { live } = setup(engine);
    live.setMode('TIKTOK_LIVE');
    for (let i = 0; i < 1440; i++) engine.update(1000 / 12);
    expect(engine.getState().tick).toBeGreaterThan(1000);
    expect(live.history.filter((h) => h.origin === 'REAL')).toEqual([]);
  });
});

describe('rankings e destaques', () => {
  it('participação no chat e curtidas; rodada × sessão', () => {
    const { live, tracker, clock } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('!maca')));
    live.handleServer(ev(chat('!bomba', JOAO)));
    clock.t += 30_000;
    live.handleServer(ev(chat('!maca')));
    live.handleServer(ev({ type: 'like', ...base(), user: JOAO, count: 30 }));
    expect(tracker.topParticipants().map((e) => [e.name, e.commands])).toEqual([
      ['Maria', 2],
      ['João', 1],
    ]);
    expect(tracker.topLikes().map((e) => [e.name, e.likes])).toEqual([['João', 30]]);
    tracker.resetRound();
    expect(tracker.topParticipants()).toEqual([]);
    expect(tracker.topParticipants(5, 'session')).toHaveLength(2); // sessão continua
  });

  it('destaque do espectador: foto, nome, comando e itens', () => {
    const { live, highlights } = setup();
    live.setMode('TIKTOK_LIVE');
    live.handleServer(ev(chat('!maca')));
    expect(highlights.current(at)).toMatchObject({
      displayName: 'Maria',
      avatarUrl: 'https://cdn.example/m.jpg',
      action: 'APPLE',
      items: 3,
    });
  });

  it('fila visual: um destaque por vez, sem sobreposição; mesmo espectador/ação somado', () => {
    const q = new HighlightQueue(1000);
    const b0 = { origin: 'REAL' as const, action: 'APPLE' as const };
    q.push({ ...b0, userId: 'a', displayName: 'A', items: 3 }, 0);
    q.push({ ...b0, userId: 'b', displayName: 'B', items: 3 }, 0);
    q.push({ ...b0, userId: 'b', displayName: 'B', items: 3 }, 0); // soma com o de B
    expect(q.current(0)?.displayName).toBe('A');
    expect(q.current(500)?.displayName).toBe('A');
    expect(q.current(1000)).toMatchObject({ displayName: 'B', items: 6 });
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
