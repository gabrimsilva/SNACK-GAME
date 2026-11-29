import { describe, expect, it } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import { GameEngine } from '../src/engine/GameEngine';
import { getGrid } from '../src/engine/grid';
import {
  DEFAULT_SPAWN_TIERS,
  countByOrigin,
  ensureAccessibleApple,
  spawnNatural,
  tierFor,
} from '../src/engine/naturalSpawner';
import { Rng } from '../src/engine/rng';
import { blocksAllExits, reachability } from '../src/engine/spawner';
import type { AIDecision, Direction, GameEvent, GameState, SnakeBrain } from '../src/engine/types';
import { createGame } from '../src/game';
import { INSTANT, makeEngine, mutable, setScene } from './helpers';

/** Cérebro que repete um laço de direções indefinidamente. */
class LoopBrain implements SnakeBrain {
  private i = 0;
  constructor(private readonly dirs: Direction[]) {}
  decide(): AIDecision {
    return { direction: this.dirs[this.i++ % this.dirs.length], mode: 'none', path: [] };
  }
}

/** Monta uma cobra de `len` células seguindo o ciclo (cabeça primeiro). */
function snakeAlongCycle(engine: GameEngine, len: number): void {
  const cycle = buildHamiltonianCycle(engine.grid)!;
  const s = mutable(engine);
  s.snake = cycle.order.slice(0, len).reverse();
  s.prevHead = s.snake[0];
  s.apples = new Set();
  s.appleOrigin = new Map();
  s.bombs = new Map();
  s.queue = [];
}

function assertNoOverlap(s: Readonly<GameState>): void {
  const all = [...s.snake, ...s.apples, ...s.bombs.keys()];
  expect(new Set(all).size).toBe(all.length);
}

describe('geração inicial de múltiplos itens', () => {
  it('cada partida começa com 40 maçãs e 8 bombas naturais', () => {
    const game = createGame({ seed: 5 });
    const s = game.getState();
    const c = countByOrigin(s);
    expect(c.naturalApples).toBe(40);
    expect(c.naturalBombs).toBe(8);
    expect(c.giftApples).toBe(0);
    assertNoOverlap(s);
  });

  it('bombas naturais iniciais respeitam distância da cabeça e saídas', () => {
    for (const seed of [1, 2, 3, 4]) {
      const game = createGame({ seed });
      const s = game.getState();
      for (const b of s.bombs.keys()) {
        expect(game.grid.manhattan(b, s.snake[0])).toBeGreaterThan(3);
      }
      const legal = game.grid.neighbors(s.snake[0]).filter((n) => !s.bombs.has(n) && !s.snake.includes(n));
      expect(legal.length).toBeGreaterThan(0);
    }
  });

  it('o reinício repõe a distribuição inicial', () => {
    const game = createGame({ seed: 8, ...INSTANT, endHoldMs: 100 });
    game.step('up'); // parede
    game.update(150);
    expect(game.getState().phase).toBe('running');
    expect(countByOrigin(game.getState()).naturalApples).toBe(40);
  });
});

describe('distribuição por percentual de ocupação', () => {
  it.each([
    [0, 40, 8],
    [0.249, 40, 8],
    [0.25, 25, 5],
    [0.49, 25, 5],
    [0.5, 15, 3],
    [0.75, 8, 1],
    [0.89, 8, 1],
    [0.9, 3, 0],
    [1, 3, 0],
  ])('ocupação %f → %i maçãs, %i bombas', (occ, apples, bombs) => {
    const t = tierFor(DEFAULT_SPAWN_TIERS, occ);
    expect(t.apples).toBe(apples);
    expect(t.bombs).toBe(bombs);
  });

  it.each([
    // maçãs pela curva progressiva (v1.4); bombas pelas faixas (inalteradas)
    [40, 40, 8], // 10%
    [120, 35, 5], // 30% (interpolado entre 40@25% e 25@40%)
    [220, 12, 3], // 55%
    [320, 1, 1], // 80% — fase final (≥ 70%): no máximo 1 maçã natural
  ])('cobra com %i células recebe %i maçãs e %i bombas', (len, apples, bombs) => {
    const game = createGame({ seed: 3 });
    snakeAlongCycle(game, len);
    spawnNatural(mutable(game), game.grid, new Rng(1), game.getConfig() as never, true);
    const c = countByOrigin(game.getState());
    expect(c.naturalApples).toBe(apples);
    expect(c.naturalBombs).toBe(bombs);
    assertNoOverlap(game.getState());
  });

  it('acima de 90%: maçã natural limitada (fase final) e nenhuma bomba natural', () => {
    const game = createGame({ seed: 3 });
    snakeAlongCycle(game, 380);
    spawnNatural(mutable(game), game.grid, new Rng(1), game.getConfig() as never, true);
    const c = countByOrigin(game.getState());
    expect(c.naturalApples).toBeLessThanOrEqual(1);
    expect(c.naturalApples).toBeGreaterThan(0);
    expect(c.naturalBombs).toBe(0);
  });

  it('respeita as células disponíveis (nunca ocupa a última célula livre)', () => {
    const game = createGame({ seed: 3 });
    snakeAlongCycle(game, 398); // 2 células livres
    spawnNatural(mutable(game), game.grid, new Rng(1), game.getConfig() as never, true);
    expect(game.getState().apples.size).toBe(1);
    expect(game.getState().queue).toHaveLength(0);
  });

  it('reposição durante a partida é gradual', () => {
    const game = createGame({ seed: 3, naturalAppleRefillPerTick: 2 });
    const s = mutable(game);
    const apples = [...s.apples].slice(0, 10);
    for (const a of apples) {
      s.apples.delete(a);
      s.appleOrigin.delete(a);
    }
    spawnNatural(s, game.grid, new Rng(2), game.getConfig() as never, false);
    expect(countByOrigin(s).naturalApples).toBe(32);
  });
});

describe('separação entre itens naturais e presentes', () => {
  it('presentes são marcados como GIFT e não contam no limite natural', () => {
    const game = createGame({ seed: 4 });
    game.dispatch({ type: 'ADD_APPLES', count: 30, source: 'gift:ana' });
    game.dispatch({ type: 'ADD_BOMBS', count: 30, source: 'gift:ana' });
    const c = countByOrigin(game.getState());
    expect(c.giftApples).toBe(30);
    expect(c.giftBombs).toBe(30);
    expect(c.naturalApples).toBe(40);
    expect(c.naturalBombs).toBe(8);
  });

  it('a geração natural não remove presentes mesmo acima dos limites', () => {
    const game = createGame({ seed: 4 });
    game.dispatch({ type: 'ADD_APPLES', count: 90 });
    snakeAlongCycle(game, 3);
    const s = mutable(game);
    for (let i = 0; i < 90; i++) {
      const c = 200 + i;
      s.apples.add(c);
      s.appleOrigin.set(c, 'gift');
    }
    // Ocupação alta → meta natural baixa; presentes devem permanecer.
    s.snake = buildHamiltonianCycle(game.grid)!.order.slice(0, 190).reverse();
    spawnNatural(s, game.grid, new Rng(1), game.getConfig() as never, true);
    expect(countByOrigin(s).giftApples).toBe(90);
  });

  it('itens naturais nunca entram na fila; presentes sem espaço aguardam', () => {
    const e = makeEngine({ width: 3, height: 3, naturalSpawn: true });
    expect(e.getState().queue).toHaveLength(0);
    e.dispatch({ type: 'ADD_APPLES', count: 50 });
    expect(e.getState().queue.length).toBeGreaterThan(0);
    expect(e.getState().queue.every((k) => k === 'apple')).toBe(true);
    expect(e.getState().queue.length).toBeLessThanOrEqual(50);
  });

  it('comer informa a origem da maçã', () => {
    const e = makeEngine();
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0]], origin: 'gift' });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('right');
    const eaten = events.find((ev) => ev.type === 'appleEaten');
    expect(eaten).toMatchObject({ origin: 'gift' });
  });

  it('a fila de presentes não bloqueia a vitória e sobrevive ao reinício', () => {
    const e = makeEngine({ width: 2, height: 2, endHoldMs: 100 });
    setScene(e, { snake: [[1, 1], [1, 0], [0, 0]], apples: [[0, 1]] });
    mutable(e).queue = ['apple', 'apple', 'bomb'];
    expect(e.step('left').ended).toBe('victory');
    e.update(150);
    expect(e.getState().phase).toBe('running');
    expect(e.getState().stats.wins).toBe(1);
  });
});

describe('expiração de bombas naturais', () => {
  it('TTLs sorteados no intervalo configurado (expiração gradual)', () => {
    const game = createGame({ seed: 9, naturalBombTtlMin: 120, naturalBombTtlMax: 300 });
    const ttls = [...game.getState().bombs.values()].map((b) => b.ttl);
    for (const t of ttls) {
      expect(t).toBeGreaterThanOrEqual(120);
      expect(t).toBeLessThanOrEqual(300);
    }
    expect(new Set(ttls).size).toBeGreaterThan(1);
  });

  it('bombas iniciais expiram em momentos diferentes e são repostas', () => {
    const e = new GameEngine(
      {
        seed: 2,
        stallLimitTicks: 10_000,
        spawnTiers: [{ upTo: 1, apples: 0, bombs: 8 }],
        naturalBombTtlMin: 20,
        naturalBombTtlMax: 80,
        naturalBombIntervalTicks: 1,
      },
      new LoopBrain(['down', 'left', 'up', 'right']),
    );
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[19, 19]] });
    spawnNatural(mutable(e), e.grid, new Rng(3), e.getConfig() as never, true);
    const initial = new Set(e.getState().bombs.keys());
    expect(initial.size).toBe(8);
    const expiredAt = new Map<number, number>();
    e.events.on((ev) => {
      if (ev.type === 'bombExpired' && initial.has(ev.cell)) expiredAt.set(ev.cell, e.getState().tick);
    });
    for (let i = 0; i < 81; i++) e.step();
    expect(e.getState().phase).toBe('running');
    expect(expiredAt.size).toBe(8);
    expect(new Set(expiredAt.values()).size).toBeGreaterThan(1);
    expect(countByOrigin(e.getState()).naturalBombs).toBeGreaterThan(0);
  });
});

describe('segurança da distribuição', () => {
  it('detecta bomba que fecharia todas as saídas imediatas', () => {
    const e = makeEngine({ width: 5, height: 5 });
    // Cabeça no canto (0,0) com corpo em (1,0): única saída é (0,1).
    setScene(e, { snake: [[0, 0], [1, 0], [2, 0]], apples: [[4, 4]] });
    expect(blocksAllExits(e.getState() as never, e.grid, e.grid.idx(0, 1))).toBe(true);
    expect(blocksAllExits(e.getState() as never, e.grid, e.grid.idx(3, 3))).toBe(false);
  });

  it('garante maçã acessível quando não há nenhuma ao alcance', () => {
    const e = makeEngine({ width: 6, height: 6 });
    // Bombas são atravessáveis (v1.2) e não isolam maçãs; sem maçã alguma, cria uma.
    setScene(e, { snake: [[0, 0]], apples: [], bombs: [[4, 5], [5, 4]] });
    const s = mutable(e);
    expect(reachability(s, e.grid).appleReachable).toBe(false);
    expect(ensureAccessibleApple(s, e.grid, new Rng(1))).toBe(true);
    expect(reachability(s, e.grid).appleReachable).toBe(true);
  });

  it('maçã cercada por bombas continua acessível (bombas são consumíveis)', () => {
    const e = makeEngine({ width: 6, height: 6 });
    setScene(e, { snake: [[0, 0]], apples: [[5, 5]], bombs: [[4, 5], [5, 4]] });
    expect(reachability(mutable(e), e.grid).appleReachable).toBe(true);
  });

  it('não cria maçã extra quando já existe uma acessível', () => {
    const e = makeEngine({ width: 6, height: 6 });
    setScene(e, { snake: [[0, 0]], apples: [[3, 3]] });
    expect(ensureAccessibleApple(mutable(e), e.grid, new Rng(1))).toBe(false);
  });

  it('itens nunca nascem sobre a cobra ou sobre outros itens', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const game = createGame({ seed });
      for (let t = 0; t < 400 && game.getState().phase === 'running'; t++) {
        if (t % 50 === 0) game.dispatch({ type: 'ADD_APPLES', count: 30 });
        game.step();
        assertNoOverlap(game.getState());
      }
    }
  }, 30_000); // pesado: na suíte completa disputa CPU com as simulações

  it('uma maçã acessível existe durante a partida', () => {
    const game = createGame({ seed: 6 });
    const grid = getGrid(20, 20);
    for (let t = 0; t < 600 && game.getState().phase === 'running'; t++) {
      game.step();
      const s = mutable(game);
      if (s.phase !== 'running') break;
      const { appleReachable, freeReachable } = reachability(s, grid);
      if (freeReachable.length > 0) expect(appleReachable).toBe(true);
    }
  });
});

describe('colisões, crescimento e vitória com a geração natural ativa', () => {
  it('cresce ao comer maçã natural e mantém o tabuleiro abastecido', () => {
    const game = createGame({ seed: 7 });
    const s = mutable(game);
    const head = s.snake[0];
    const target = game.grid.move(head, 'right')!;
    s.bombs.delete(target);
    s.apples.add(target);
    s.appleOrigin.set(target, 'natural');
    const len = s.snake.length;
    expect(game.step('right').ate).toBe(true);
    expect(game.getState().snake).toHaveLength(len + 1);
    expect(countByOrigin(game.getState()).naturalApples).toBeGreaterThanOrEqual(40);
  });

  it('bomba natural é consumida sem encerrar a partida', () => {
    const game = createGame({ seed: 7 });
    const s = mutable(game);
    const target = game.grid.move(s.snake[0], 'right')!;
    s.apples.delete(target);
    s.bombs.set(target, { cell: target, ttl: 100, origin: 'natural' });
    expect(game.step('right').ended).toBeNull();
    expect(game.getState().bombs.has(target)).toBe(false);
    expect(game.getState().snake.length).toBeGreaterThanOrEqual(3);
  });

  it('colisão com parede e corpo continuam valendo', () => {
    const a = createGame({ seed: 7 });
    expect(a.step('up').ended).toBe('wall');
    const b = createGame({ seed: 7 });
    setScene(b, { snake: [[1, 1], [2, 1], [2, 2], [1, 2], [0, 2]], apples: [[9, 9]] });
    expect(b.step('down').ended).toBe('self');
  });

  it('a geração natural não impede a vitória (tabuleiro 4x4 completo)', () => {
    const game = createGame({ width: 4, height: 4, seed: 1 });
    let steps = 0;
    while (game.getState().phase === 'running' && steps < 20_000) {
      game.step();
      steps++;
    }
    expect(game.getState().endReason).toBe('victory');
  });

  it.each([1, 2, 3])('vence 20x20 com a distribuição natural padrão (seed %i)', (seed) => {
    const game = createGame({ seed });
    let steps = 0;
    while (game.getState().phase === 'running' && steps < 200_000) {
      game.step();
      steps++;
    }
    expect(game.getState().endReason).toBe('victory');
  }, 60_000);
});
