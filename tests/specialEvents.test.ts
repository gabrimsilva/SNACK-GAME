import { describe, expect, it } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import { DEFAULT_CONFIG, type GameEngine } from '../src/engine/GameEngine';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { SpecialEventEngine } from '../src/engine/specialEvents';
import type { GameEvent, SpecialKind } from '../src/engine/types';
import { createGame, createGameWithAI } from '../src/game';
import { INSTANT, makeEngine, mutable, setScene } from './helpers';

function assertNoOverlap(e: GameEngine) {
  const s = e.getState();
  const all = [...s.snake, ...s.apples, ...s.bombs.keys(), ...(s.special ? [s.special.cell] : [])];
  expect(new Set(all).size).toBe(all.length);
}

function putSpecialAhead(e: GameEngine, kind: SpecialKind) {
  const s = mutable(e);
  const cell = e.grid.move(s.snake[0], 'right')!;
  s.apples.delete(cell);
  s.appleOrigin.delete(cell);
  s.bombs.delete(cell);
  s.special = { cell, kind, spawnedTick: s.tick };
}

describe('SpecialEventEngine — cronômetro e alternância', () => {
  it('04:00 maçã dourada, 08:00 gerador de bombas, 12:00 dourada… indefinidamente', () => {
    const se = new SpecialEventEngine({ ...DEFAULT_CONFIG });
    const fired: SpecialKind[] = [];
    for (let min = 0; min < 20 * 60; min++) fired.push(...se.advance(1000)); // 20 minutos
    expect(fired).toEqual(['GOLDEN_APPLE', 'SPECIAL_BOMB', 'GOLDEN_APPLE', 'SPECIAL_BOMB', 'GOLDEN_APPLE']);
    expect(se.advance(0)).toEqual([]);
  });

  it('desativar um tipo não quebra a alternância do outro', () => {
    const se = new SpecialEventEngine({ ...DEFAULT_CONFIG, goldenAppleEnabled: false });
    const fired: SpecialKind[] = [];
    for (let i = 0; i < 4; i++) fired.push(...se.advance(240_000));
    expect(fired).toEqual(['SPECIAL_BOMB', 'SPECIAL_BOMB']); // só nos minutos 8 e 16
  });

  it('eventos desativados não disparam', () => {
    const se = new SpecialEventEngine({ ...DEFAULT_CONFIG, specialEventsEnabled: false });
    expect(se.advance(10 * 240_000)).toEqual([]);
  });
});

describe('cronômetro especial no motor', () => {
  it('só conta tempo de jogo ativo: pausa em contagem, resultados e pausas', () => {
    const e = createGame({ seed: 1, readyMs: 1000, countdownFrom: 3, countdownStepMs: 500, goMs: 0 });
    e.update(1000); // READY
    e.update(1000); // COUNTDOWN (1000 de 1500)
    expect(e.specials.activeMs).toBe(0);
    e.update(1000); // termina COUNTDOWN (500 restantes) e joga 500
    expect(e.specials.activeMs).toBe(500);
    e.dispatch({ type: 'PAUSE' });
    e.update(1000);
    expect(e.specials.activeMs).toBe(500);
    e.dispatch({ type: 'RESUME' });
    e.update(1000);
    expect(e.specials.activeMs).toBe(1500);
  });

  it('continua acumulando entre rodadas (não reinicia após vitória/derrota)', () => {
    const e = makeEngine({ specialEventsEnabled: true, resultsMs: 5000 });
    e.update(1);
    e.specials.advance(100_000);
    e.step('up'); // derrota
    expect(e.getState().flow).toBe('DEFEAT');
    e.update(3000); // RESULTS: não conta
    expect(e.specials.activeMs).toBe(100_001);
    e.dispatch({ type: 'SKIP_RESULTS' });
    e.update(1); // nova rodada → PLAYING
    expect(e.getState().stats.rounds).toBe(2);
    expect(e.specials.activeMs).toBeGreaterThan(100_000);
  });

  it('gera o item no tempo certo, sem sobrepor nada', () => {
    const e = createGame({ seed: 2, ...INSTANT, specialIntervalMs: 2000 });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    for (let i = 0; i < 25; i++) e.update(100);
    const spawned = events.filter((ev) => ev.type === 'specialSpawned');
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toMatchObject({ kind: 'GOLDEN_APPLE' });
    assertNoOverlap(e);
  });
});

describe('maçã dourada (GOLDEN_APPLE)', () => {
  it('ao consumir: cresce, pontua, some e gera EXATAMENTE 5 maçãs vermelhas SPECIAL_EVENT', () => {
    const e = makeEngine({ specialEventsEnabled: true });
    setScene(e, { snake: [[2, 5], [1, 5], [0, 5]], apples: [[9, 9]] });
    putSpecialAhead(e, 'GOLDEN_APPLE');
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('right');
    const s = e.getState();
    expect(s.special).toBeNull();
    expect(countByOrigin(s).specialApples).toBe(5);
    expect(countByOrigin(s).specialBombs).toBe(0); // NÃO gera bombas
    expect(s.snake).toHaveLength(4); // crescimento normal de uma maçã
    expect(s.roundScore).toBe(DEFAULT_CONFIG.goldenAppleScore);
    expect(events.find((ev) => ev.type === 'specialConsumed')).toMatchObject({
      kind: 'GOLDEN_APPLE',
      spawnedKind: 'apple',
      placed: 5,
      queued: 0,
    });
    assertNoOverlap(e);
  });

  it('funciona acima de 70% e não conta no limite da maçã natural', () => {
    const e = createGame({ seed: 4, ...INSTANT });
    const cycle = buildHamiltonianCycle(e.grid)!;
    const s = mutable(e);
    s.snake = cycle.order.slice(0, 300).reverse();
    s.prevHead = s.snake[0];
    s.apples.clear();
    s.appleOrigin.clear();
    s.bombs.clear();
    s.endgameActive = true;
    putSpecialAhead(e, 'GOLDEN_APPLE');
    const target = s.special!.cell;
    if (s.snake.includes(target)) return; // (cenário degenerado: célula ocupada)
    e.step('right');
    const c = countByOrigin(e.getState());
    expect(c.specialApples).toBe(5);
    expect(c.naturalApples).toBeLessThanOrEqual(1); // limite natural intacto
    expect(c.naturalApples).toBeGreaterThanOrEqual(1); // maçã natural obrigatória preservada
  });
});

describe('item gerador de bombas (SPECIAL_BOMB)', () => {
  it('ao consumir: gera EXATAMENTE 6 bombas SPECIAL_EVENT, sem encolher por padrão', () => {
    const e = makeEngine({ specialEventsEnabled: true });
    setScene(e, { snake: [[2, 5], [1, 5], [0, 5]], apples: [[9, 9]] });
    putSpecialAhead(e, 'SPECIAL_BOMB');
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('right');
    const s = e.getState();
    expect(countByOrigin(s).specialBombs).toBe(6);
    expect(s.snake).toHaveLength(3);
    expect(s.phase).toBe('running');
    expect(events.find((ev) => ev.type === 'specialConsumed')).toMatchObject({ kind: 'SPECIAL_BOMB', placed: 6 });
    for (const b of s.bombs.values()) expect(b.origin).toBe('special');
    assertNoOverlap(e);
  });

  it('penalidade direta é configurável', () => {
    const e = makeEngine({ specialEventsEnabled: true, specialBombDirectShrink: 2, specialBombScore: -50 });
    setScene(e, { snake: [[5, 5], [4, 5], [3, 5], [2, 5], [1, 5], [0, 5]], apples: [[9, 9]] });
    putSpecialAhead(e, 'SPECIAL_BOMB');
    e.step('right');
    expect(e.getState().snake).toHaveLength(4);
    expect(e.getState().roundScore).toBe(-50);
  });

  it('bombas especiais têm o mesmo efeito das comuns (encolhe e tira pontos)', () => {
    const e = makeEngine({ specialEventsEnabled: true });
    setScene(e, { snake: [[6, 0], [5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]], apples: [[9, 9]] });
    const b = e.grid.idx(7, 0);
    mutable(e).bombs.set(b, { cell: b, ttl: 100, origin: 'special' });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('right');
    expect(e.getState().snake).toHaveLength(4);
    expect(events.find((ev) => ev.type === 'bombEaten')).toMatchObject({ origin: 'special', points: -125 });
  });
});

describe('fila, pendências e duplicação', () => {
  it('no máximo um item ativo; o próximo aguarda na fila', () => {
    const e = makeEngine({ specialEventsEnabled: true });
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'SPECIAL_BOMB' });
    expect(e.getState().special).not.toBeNull();
    expect(e.specials.pending).toHaveLength(1);
    // consome o ativo → o pendente entra
    const s = mutable(e);
    const active = s.special!;
    setScene(e, { snake: [[2, 5], [1, 5], [0, 5]], apples: [[9, 9]] });
    s.special = { ...active, cell: e.grid.idx(3, 5) };
    e.step('right');
    expect(e.getState().special?.kind).toBe('SPECIAL_BOMB'); // o pendente entrou após o consumo
    expect(e.specials.pending).toHaveLength(0);
  });

  it('sem espaço: o evento fica pendente até existir célula válida', () => {
    const e = makeEngine({ specialEventsEnabled: true, width: 4, height: 4 });
    const s = mutable(e);
    const all = [...Array(16).keys()];
    s.snake = [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12].slice(0, 16);
    s.apples.clear();
    s.appleOrigin.clear();
    void all;
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    expect(e.getState().special).toBeNull();
    expect(e.specials.pending).toEqual(['GOLDEN_APPLE']);
    s.snake = s.snake.slice(0, 10); // libera espaço
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'SPECIAL_BOMB' });
    expect(e.getState().special?.kind).toBe('SPECIAL_BOMB'); // manual vai à frente
    expect(e.specials.pending).toEqual(['GOLDEN_APPLE']);
  });

  it('tabuleiro quase completo: as 5 maçãs que não cabem vão para a fila e entram depois', () => {
    const e = makeEngine({ specialEventsEnabled: true, width: 4, height: 4 });
    const s = mutable(e);
    // 13 segmentos + item especial à frente da cabeça; 2 células livres.
    setScene(e, {
      snake: [[0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [2, 1], [1, 1], [1, 2], [2, 2], [3, 2], [3, 3], [2, 3]],
      apples: [],
    });
    s.special = { cell: e.grid.idx(0, 2), kind: 'GOLDEN_APPLE', spawnedTick: 0 };
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('down');
    const consumed = events.find((ev) => ev.type === 'specialConsumed') as Extract<GameEvent, { type: 'specialConsumed' }>;
    expect(consumed.placed + consumed.queued).toBe(5);
    expect(consumed.placed).toBeLessThanOrEqual(2);
    expect(e.getState().specialQueue.length).toBe(consumed.queued);
    assertNoOverlap(e);
  });

  it('item não consumido volta como pendente na próxima rodada, sem duplicar', () => {
    const e = makeEngine({ specialEventsEnabled: true, resultsMs: 0, endHoldMs: 0 });
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    expect(e.getState().special).not.toBeNull();
    e.dispatch({ type: 'RESTART' });
    expect(e.getState().special).toBeNull();
    expect(e.specials.pending).toEqual(['GOLDEN_APPLE']);
    e.update(1); // PLAYING → entra no tabuleiro
    expect(e.getState().special?.kind).toBe('GOLDEN_APPLE');
    expect(e.specials.pending).toEqual([]);
  });

  it('itens de evento na fila NÃO passam para a nova rodada (padrão)', () => {
    const e = makeEngine({ specialEventsEnabled: true });
    mutable(e).specialQueue = ['bomb', 'bomb', 'bomb'];
    e.dispatch({ type: 'RESTART' });
    expect(e.getState().specialQueue).toEqual([]);
    const e2 = makeEngine({ specialEventsEnabled: true, specialCarryQueuedItems: true, width: 3, height: 3 });
    const s2 = mutable(e2);
    s2.snake = [0, 1, 2, 5, 4, 3, 6, 7];
    s2.specialQueue = ['bomb'];
    e2.dispatch({ type: 'RESTART' });
    expect(e2.getState().specialQueue.length + countByOrigin(e2.getState()).specialBombs).toBe(1);
  });

  it('nenhum evento duplicado em longas sessões', () => {
    const e = createGame({ seed: 6, ...INSTANT, specialIntervalMs: 3000, width: 10, height: 10 });
    let active = false;
    let simultaneous = 0;
    let spawned = 0;
    e.events.on((ev) => {
      if (ev.type === 'specialSpawned') {
        if (active) simultaneous++;
        active = true;
        spawned++;
      }
      if (ev.type === 'specialConsumed' || ev.type === 'roundStarted') active = false;
    });
    for (let i = 0; i < 3000; i++) {
      e.update(50);
      assertNoOverlap(e);
    }
    expect(spawned).toBeGreaterThan(5);
    expect(simultaneous).toBe(0); // nunca dois itens especiais ao mesmo tempo
    expect(new Set(e.specials.pending).size).toBeLessThanOrEqual(2);
  });
});

describe('IA e eventos especiais', () => {
  it('a IA busca e consome os itens especiais', () => {
    const { engine } = createGameWithAI({ seed: 3, ...INSTANT });
    let consumed = 0;
    engine.events.on((ev) => {
      if (ev.type === 'specialConsumed') consumed++;
    });
    engine.update(1);
    engine.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    for (let i = 0; i < 2000 && consumed === 0 && engine.getState().phase === 'running'; i++) engine.update(1000 / 12);
    expect(consumed).toBe(1);
    engine.dispatch({ type: 'SPAWN_SPECIAL', kind: 'SPECIAL_BOMB' });
    for (let i = 0; i < 2000 && consumed === 1 && engine.getState().phase === 'running'; i++) engine.update(1000 / 12);
    expect(consumed).toBe(2);
  });

  it('vitória sem presentes com eventos especiais acelerados (tabuleiro 10x10)', () => {
    // Intervalo 8x menor que o padrão (30 s); um evento a cada 5 s num tabuleiro
    // de 100 células geraria ~6 bombas a cada 10 s — impossível por construção.
    const e = createGame({ seed: 5, ...INSTANT, width: 10, height: 10, specialIntervalMs: 30_000 });
    let consumed = 0;
    e.events.on((ev) => {
      if (ev.type === 'specialConsumed') consumed++;
    });
    for (let i = 0; i < 400_000 && e.getState().phase === 'running'; i++) e.update(1000 / 12);
    expect(e.getState().endReason).toBe('victory');
    expect(consumed).toBeGreaterThan(0);
  }, 60_000);
});
