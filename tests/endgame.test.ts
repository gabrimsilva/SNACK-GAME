import { describe, expect, it } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import type { GameEngine } from '../src/engine/GameEngine';
import { countByOrigin, spawnNatural } from '../src/engine/naturalSpawner';
import { Rng } from '../src/engine/rng';
import { reachability } from '../src/engine/spawner';
import type { GameConfig } from '../src/engine/types';
import { createGame } from '../src/game';
import { mutable } from './helpers';

/** Cobra de `len` células ao longo da serpentina; remove todos os itens. */
function snakeAlong(e: GameEngine, len: number): void {
  const cycle = buildHamiltonianCycle(e.grid)!;
  const s = mutable(e);
  s.snake = cycle.order.slice(0, len).reverse();
  s.prevHead = s.snake[0];
  s.apples = new Set();
  s.appleOrigin = new Map();
  s.bombs = new Map();
  s.queue = [];
  s.endgameActive = false;
}

const cfg = (e: GameEngine) => e.getConfig() as GameConfig;
const game = (extra: Partial<GameConfig> = {}) => createGame({ seed: 3, specialEventsEnabled: false, ...extra });

describe('fase final: no máximo 1 maçã natural a partir de 70%', () => {
  it('abaixo de 70% mantém a distribuição dinâmica; a partir de 70% limita a 1', () => {
    const e = game();
    snakeAlong(e, 270); // 67,5% — curva progressiva (v1.4): entre 4 (65%) e 2 (68%)
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    expect(countByOrigin(e.getState()).naturalApples).toBe(2);
    expect(e.getState().endgameActive).toBe(false);

    snakeAlong(e, 280); // 70%
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    expect(countByOrigin(e.getState()).naturalApples).toBe(1);
    expect(e.getState().endgameActive).toBe(true);
  });

  it('maçãs existentes na transição são consumidas sem reposição até o novo limite', () => {
    const e = game();
    snakeAlong(e, 290);
    const s = mutable(e);
    const free = [...Array(400).keys()].filter((c) => !s.snake.includes(c)).slice(0, 5);
    for (const c of free) {
      s.apples.add(c);
      s.appleOrigin.set(c, 'natural');
    }
    const rng = new Rng(2);
    for (let i = 0; i < 4; i++) {
      spawnNatural(s, e.grid, rng, cfg(e), false);
      expect(countByOrigin(s).naturalApples).toBe(5 - i); // nada é reposto
      s.apples.delete(free[i]);
      s.appleOrigin.delete(free[i]);
    }
    spawnNatural(s, e.grid, rng, cfg(e), false);
    expect(countByOrigin(s).naturalApples).toBe(1); // ainda resta a 5ª
  });

  it('quando a última maçã natural é consumida, nasce outra imediatamente, livre e acessível', () => {
    const e = game();
    snakeAlong(e, 300);
    const s = mutable(e);
    s.tick = 1;
    spawnNatural(s, e.grid, new Rng(5), cfg(e), false);
    const naturals = [...s.apples].filter((c) => s.appleOrigin.get(c) === 'natural');
    expect(naturals).toHaveLength(1);
    const { freeReachable, dist } = reachability(s, e.grid);
    void freeReachable;
    expect(dist[naturals[0]]).toBeGreaterThan(0); // acessível pela cabeça
    expect(dist[naturals[0]]).toBeLessThanOrEqual(cfg(e).endgameSpawnMaxDistance);
    expect(s.snake).not.toContain(naturals[0]);
  });

  it('atraso de reposição configurável', () => {
    const e = game({ endgameRefillDelayTicks: 3 });
    snakeAlong(e, 300);
    const s = mutable(e);
    const rng = new Rng(1);
    spawnNatural(s, e.grid, rng, cfg(e), false);
    spawnNatural(s, e.grid, rng, cfg(e), false);
    expect(countByOrigin(s).naturalApples).toBe(0);
    spawnNatural(s, e.grid, rng, cfg(e), false);
    expect(countByOrigin(s).naturalApples).toBe(1);
  });

  it('presentes na fase final não sofrem o limite (3/30/90/300 maçãs + fila)', () => {
    const e = game({ readyMs: 0 });
    snakeAlong(e, 300); // 100 células livres
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    e.dispatch({ type: 'ADD_APPLES', count: 300, source: 'gift:ana' });
    const s = e.getState();
    const c = countByOrigin(s);
    expect(c.naturalApples).toBe(1);
    expect(c.giftApples + s.queue.filter((k) => k === 'apple').length).toBe(300);
    spawnNatural(mutable(e), e.grid, new Rng(2), cfg(e), false);
    expect(countByOrigin(e.getState()).giftApples).toBe(c.giftApples); // nunca removidas
  });

  it('bomba que derruba abaixo de 70% retoma a distribuição; volta a limitar ao atingir 70%', () => {
    const e = game();
    snakeAlong(e, 285);
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    expect(e.getState().endgameActive).toBe(true);
    // encolhe (como após uma bomba) para 66%
    mutable(e).snake = mutable(e).snake.slice(0, 265);
    const s = mutable(e);
    const rng = new Rng(3);
    const start = countByOrigin(s).naturalApples;
    for (let i = 0; i < 12; i++) {
      s.tick = i + 1;
      spawnNatural(s, e.grid, rng, cfg(e), false);
    }
    // retomada progressiva (v1.4: 1 maçã a cada `naturalRestoreIntervalTicks`)
    expect(countByOrigin(s).naturalApples).toBeGreaterThan(start);
    expect(s.endgameActive).toBe(false);
    snakeAlong(e, 290);
    spawnNatural(mutable(e), e.grid, rng, cfg(e), false);
    expect(e.getState().endgameActive).toBe(true);
  });

  it('pode ser desativada por configuração', () => {
    const e = game({ endgameAppleLimitEnabled: false });
    snakeAlong(e, 300);
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    expect(countByOrigin(e.getState()).naturalApples).toBe(8); // faixa 75–90%
  });

  it('não altera a distribuição natural de bombas', () => {
    const a = game();
    const b = game({ endgameAppleLimitEnabled: false });
    snakeAlong(a, 300);
    snakeAlong(b, 300);
    spawnNatural(mutable(a), a.grid, new Rng(1), cfg(a), true);
    spawnNatural(mutable(b), b.grid, new Rng(1), cfg(b), true);
    expect(countByOrigin(a.getState()).naturalBombs).toBe(countByOrigin(b.getState()).naturalBombs);
  });
});
