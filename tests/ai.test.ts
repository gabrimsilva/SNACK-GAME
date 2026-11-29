import { describe, expect, it } from 'vitest';
import { repairCycle } from '../src/ai/cycleRepair';
import { floodFillCount } from '../src/ai/floodFill';
import {
  buildHamiltonianCycle,
  buildRandomHamiltonianCycle,
  isBodyCycleOrdered,
  isValidCycle,
  orderedPrefix,
} from '../src/ai/hamiltonian';
import { aStar } from '../src/ai/pathfinding';
import { ProgressMonitor } from '../src/ai/progressMonitor';
import { legalMoves, simFromWorld, simulateMove } from '../src/ai/simulation';
import { SnakeAI } from '../src/ai/SnakeAI';
import { getGrid } from '../src/engine/grid';
import { Rng } from '../src/engine/rng';
import type { WorldView } from '../src/engine/types';
import { createGame, createGameWithAI } from '../src/game';
import { setScene } from './helpers';

const RULES = { growthPerApple: 1, bombShrink: 3, minLength: 3 };

describe('ciclos Hamiltonianos', () => {
  it.each([
    [20, 20],
    [4, 6],
    [5, 4],
    [2, 2],
  ])('serpentina válida em %ix%i', (w, h) => {
    const g = getGrid(w, h);
    expect(isValidCycle(g, buildHamiltonianCycle(g)!)).toBe(true);
  });

  it('não existe ciclo para dimensões ímpares', () => {
    expect(buildHamiltonianCycle(getGrid(5, 5))).toBeNull();
    expect(buildRandomHamiltonianCycle(getGrid(5, 5), Math.random)).toBeNull();
  });

  it('ciclos aleatórios em labirinto são válidos e variam', () => {
    const g = getGrid(20, 20);
    const rng = new Rng(3);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const c = buildRandomHamiltonianCycle(g, () => rng.next())!;
      expect(isValidCycle(g, c)).toBe(true);
      seen.add(c.order.slice(0, 40).join(','));
    }
    expect(seen.size).toBeGreaterThan(45);
  });

  it('ciclo em labirinto tem muitas curvas (não é serpentina)', () => {
    const g = getGrid(20, 20);
    const rng = new Rng(4);
    const c = buildRandomHamiltonianCycle(g, () => rng.next())!;
    let turns = 0;
    for (let k = 0; k < c.length; k++) {
      const a = c.order[k];
      const b = c.order[(k + 1) % c.length];
      const d = c.order[(k + 2) % c.length];
      if (g.direction(a, b) !== g.direction(b, d)) turns++;
    }
    expect(turns / c.length).toBeGreaterThan(0.4);
  });

  it('detecta corpo ordenado e prefixo ordenado', () => {
    const g = getGrid(6, 6);
    const cycle = buildHamiltonianCycle(g)!;
    const ordered = [cycle.order[5], cycle.order[4], cycle.order[3]];
    expect(isBodyCycleOrdered(cycle, ordered)).toBe(true);
    expect(isBodyCycleOrdered(cycle, [...ordered].reverse())).toBe(false);
    expect(orderedPrefix(cycle, ordered)).toBe(3);
  });
});

describe('Flood Fill, A* e simulação', () => {
  it('flood fill respeita bloqueios', () => {
    const g = getGrid(5, 5);
    const blocked = new Uint8Array(25);
    for (let y = 0; y < 5; y++) blocked[g.idx(2, y)] = 1;
    expect(floodFillCount(g, g.idx(0, 0), blocked)).toBe(10);
  });

  it('A* encontra o caminho mais curto', () => {
    const g = getGrid(10, 10);
    expect(aStar(g, [g.idx(0, 0)], new Set(), [g.idx(3, 4)])).toHaveLength(7);
  });

  it('A* usa células que a cauda vai liberar', () => {
    const g = getGrid(3, 3);
    const snake = [g.idx(0, 0), g.idx(0, 1), g.idx(1, 1), g.idx(1, 0)];
    expect(aStar(g, snake, new Set(), [g.idx(2, 0)])).toEqual([g.idx(1, 0), g.idx(2, 0)]);
  });

  it('simulação: bomba é atravessável e encolhe a cobra', () => {
    const g = getGrid(10, 10);
    const snake = [5, 4, 3, 2, 1, 0].map((x) => g.idx(x, 0));
    const sim = { snake, apples: new Set<number>(), bombs: new Set([g.idx(6, 0)]), growth: 0, rules: RULES, specials: new Map() };
    expect(legalMoves(g, sim)).toContain(g.idx(6, 0));
    const after = simulateMove(g, sim, g.idx(6, 0))!;
    expect(after.snake).toHaveLength(3);
    expect(after.bombs.size).toBe(0);
  });

  it('simulação respeita comprimento mínimo e crescimento configurável', () => {
    const g = getGrid(10, 10);
    const snake = [3, 2, 1, 0].map((x) => g.idx(x, 0));
    const bomb = { snake, apples: new Set<number>(), bombs: new Set([g.idx(4, 0)]), growth: 0, rules: RULES, specials: new Map() };
    expect(simulateMove(g, bomb, g.idx(4, 0))!.snake).toHaveLength(3);
    const grow = {
      snake,
      apples: new Set([g.idx(4, 0)]),
      bombs: new Set<number>(),
      growth: 0,
      rules: { ...RULES, growthPerApple: 3 },
      specials: new Map(),
    };
    const a1 = simulateMove(g, grow, g.idx(4, 0))!;
    expect(a1.snake).toHaveLength(5);
    expect(a1.growth).toBe(2);
  });
});

describe('reparo de ciclo', () => {
  it('cria um ciclo em que o corpo atual está ordenado', () => {
    const g = getGrid(10, 10);
    const body: number[] = [];
    for (let x = 0; x <= 9; x++) body.push(g.idx(x, 9));
    for (let x = 9; x >= 0; x--) body.push(g.idx(x, 8));
    const snakeHeadFirst = body.reverse(); // cabeça em (0,8), cauda em (0,9)
    const moved = [g.idx(0, 7), ...snakeHeadFirst.slice(0, -1)]; // sobe 1: cauda libera (0,9)
    const rng = new Rng(1);
    const cyc = repairCycle(g, moved, 30_000, () => rng.next())!;
    expect(cyc).not.toBeNull();
    expect(orderedPrefix(cyc, moved)).toBeGreaterThan(0);
  });
});

describe('monitor de progresso', () => {
  it('detecta laço repetitivo sem consumo e registra recuperação', () => {
    const g = getGrid(10, 10);
    const m = new ProgressMonitor({ noProgressLimit: 0, loopSensitivity: 0.6 });
    const loop = [g.idx(0, 0), g.idx(1, 0), g.idx(1, 1), g.idx(0, 1)];
    const world = (head: number, apples: number[]): WorldView => ({
      width: 10,
      height: 10,
      snake: [head],
      apples: new Set(apples),
      bombs: new Set(),
      pendingGrowth: 0,
      rules: RULES,
      specials: new Map(),
    });
    for (let i = 0; i < 120; i++) m.observe(world(loop[i % 4], [g.idx(9, 9)]), g);
    expect(m.inLoop).toBe(true);
    expect(m.stats.loopsDetected).toBe(1);
    expect(m.urgency()).toBeGreaterThanOrEqual(0.7);
    m.observe(world(g.idx(1, 0), []), g); // maçã consumida
    expect(m.inLoop).toBe(false);
    expect(m.stats.loopsRecovered).toBe(1);
  });

  it('acompanha a idade das maçãs (maçãs esquecidas)', () => {
    const g = getGrid(10, 10);
    const m = new ProgressMonitor({ noProgressLimit: 0, loopSensitivity: 0.6 });
    const w = (apples: number[]): WorldView => ({
      width: 10,
      height: 10,
      snake: [0],
      apples: new Set(apples),
      bombs: new Set(),
      pendingGrowth: 0,
      rules: RULES,
      specials: new Map(),
    });
    m.observe(w([50]), g);
    for (let i = 0; i < 10; i++) m.observe(w([50, 60]), g);
    expect(m.oldestApple()).toBe(50);
    expect(m.appleAge(50)).toBeGreaterThan(m.appleAge(60));
  });
});

describe('decisões da IA', () => {
  it('bombas não alteram a trajetória (sem desvio deliberado)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const a = createGame({ width: 10, height: 10, naturalSpawn: false, seed });
      setScene(a, { snake: [[2, 2], [1, 2], [0, 2]], apples: [[7, 6]] });
      const bombs = new Set([a.grid.idx(3, 2), a.grid.idx(2, 3), a.grid.idx(2, 1)]);
      const d1 = new SnakeAI({ seed }).decide(a.worldView());
      const d2 = new SnakeAI({ seed }).decide({ ...a.worldView(), bombs });
      expect(d2.direction).toBe(d1.direction);
    }
  });

  it('passa por bombas no caminho, encolhe e continua jogando', () => {
    const { engine } = createGameWithAI({ width: 10, height: 10, naturalSpawn: false, seed: 2, bombLifetimeTicks: 0 });
    let ate = 0;
    engine.events.on((e) => {
      if (e.type === 'bombEaten') ate++;
    });
    engine.dispatch({ type: 'ADD_BOMBS', count: 40 });
    for (let i = 0; i < 600 && engine.getState().phase === 'running'; i++) engine.step();
    expect(ate).toBeGreaterThan(0);
    expect(engine.getState().phase).not.toBe('lost');
  });

  it('usa o corredor seguro do ciclo-guia no regime normal', () => {
    const { engine, ai } = createGameWithAI({ seed: 3 });
    for (let i = 0; i < 50; i++) engine.step();
    expect(ai.currentCycle).not.toBeNull();
    expect(['corridor', 'cycle']).toContain(engine.getState().lastDecision?.mode);
  });

  it('sempre escolhe um movimento legal quando existe', () => {
    for (const seed of [1, 2, 3]) {
      const game = createGame({ width: 12, height: 12, seed });
      const rng = new Rng(seed);
      const ai = new SnakeAI({ seed });
      for (let t = 0; t < 1500 && game.getState().phase === 'running'; t++) {
        if (t % 40 === 0) game.dispatch({ type: 'ADD_BOMBS', count: 2 + rng.int(4) });
        if (t % 25 === 0) game.dispatch({ type: 'ADD_APPLES', count: 3 });
        const world = game.worldView();
        const grid = getGrid(world.width, world.height);
        const sim = simFromWorld(world);
        const legal = legalMoves(grid, sim);
        const d = ai.decide(world);
        if (legal.length > 0) {
          const next = grid.move(world.snake[0], d.direction)!;
          expect(simulateMove(grid, sim, next)).not.toBeNull();
        }
        game.step(d.direction);
      }
      expect(['wall', 'self']).not.toContain(game.getState().endReason ?? 'none');
    }
  });

  it.each([1, 2, 3])('vence uma partida 10x10 (seed %i)', (seed) => {
    const game = createGame({ width: 10, height: 10, seed });
    let steps = 0;
    while (game.getState().phase === 'running' && steps < 50_000) {
      game.step();
      steps++;
    }
    expect(game.getState().endReason).toBe('victory');
  });

  it('vence uma partida completa 20x20 sem geração natural', () => {
    const game = createGame({ seed: 42, naturalSpawn: false });
    let steps = 0;
    while (game.getState().phase === 'running' && steps < 200_000) {
      game.step();
      steps++;
    }
    expect(game.getState().endReason).toBe('victory');
    expect(game.getState().snake).toHaveLength(400);
  }, 60_000);

  it('aleatoriedade controlada: sementes diferentes geram trajetórias diferentes', () => {
    const trace = (seed: number) => {
      const game = createGame({ seed: 7, naturalSpawn: false }, { seed });
      const out: number[] = [];
      for (let i = 0; i < 200; i++) {
        game.step();
        out.push(game.getState().snake[0]);
      }
      return out.join(',');
    };
    expect(trace(1)).not.toBe(trace(2));
    expect(trace(1)).toBe(trace(1));
  });
});
