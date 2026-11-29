/**
 * v1.4 — redução GRADUAL das maçãs naturais (curva interpolada). A redução
 * acontece só pelo controle da reposição: nenhuma maçã existente é removida.
 */
import { describe, expect, it } from 'vitest';
import { buildHamiltonianCycle } from '../src/ai/hamiltonian';
import type { GameEngine } from '../src/engine/GameEngine';
import { DEFAULT_APPLE_CURVE, countByOrigin, curveApples, spawnNatural } from '../src/engine/naturalSpawner';
import { Rng } from '../src/engine/rng';
import { reachability } from '../src/engine/spawner';
import type { GameConfig, GameEvent } from '../src/engine/types';
import { createGame } from '../src/game';
import { INSTANT, mutable } from './helpers';

const cfg = (e: GameEngine) => e.getConfig() as GameConfig;

/**
 * "Cresce" a cobra ao longo da serpentina, uma célula por passo, como se
 * estivesse comendo: a célula nova vira cabeça (maçã ali = comida).
 */
function makeGrower(e: GameEngine, startLen: number) {
  const order = buildHamiltonianCycle(e.grid)!.order;
  const s = mutable(e);
  let len = startLen;
  s.snake = order.slice(0, len).reverse();
  s.prevHead = s.snake[0];
  s.apples.clear();
  s.appleOrigin.clear();
  s.bombs.clear();
  s.endgameActive = false;
  s.lastNaturalTarget = -1;
  const rng = new Rng(7);
  return {
    grow(): { eaten: number } {
      const next = order[len];
      let eaten = 0;
      if (s.apples.has(next)) {
        s.apples.delete(next);
        s.appleOrigin.delete(next);
        eaten = 1;
      }
      len++;
      s.snake.unshift(next);
      s.tick++;
      spawnNatural(s, e.grid, rng, cfg(e), false);
      return { eaten };
    },
    get len() {
      return len;
    },
  };
}

describe('curva progressiva de maçãs naturais', () => {
  it('segue a tabela e interpola entre os pontos', () => {
    const c = DEFAULT_APPLE_CURVE;
    expect(curveApples(c, 0.1)).toBe(40);
    expect(curveApples(c, 0.25)).toBe(40);
    expect(curveApples(c, 0.4)).toBe(25);
    expect(curveApples(c, 0.5)).toBe(15);
    expect(curveApples(c, 0.55)).toBe(12);
    expect(curveApples(c, 0.6)).toBe(8);
    expect(curveApples(c, 0.65)).toBe(4);
    expect(curveApples(c, 0.68)).toBe(2);
    expect(curveApples(c, 0.7)).toBe(1);
    expect(curveApples(c, 0.95)).toBe(1);
    expect(curveApples(c, 0.45)).toBe(20); // interpolado
    expect(curveApples(c, 0.625)).toBe(6); // interpolado
  });

  it('é monotônica e sem degraus grandes (passo de 1 célula muda no máximo 1–2 maçãs)', () => {
    let prev = curveApples(DEFAULT_APPLE_CURVE, 0);
    for (let cells = 1; cells <= 400; cells++) {
      const v = curveApples(DEFAULT_APPLE_CURVE, cells / 400);
      expect(v).toBeLessThanOrEqual(prev);
      expect(prev - v).toBeLessThanOrEqual(2);
      prev = v;
    }
  });
});

describe('crescimento natural entre 50% e 70%', () => {
  it('as maçãs só diminuem quando são comidas; a reposição acompanha a curva', () => {
    const e = createGame({ seed: 3, specialEventsEnabled: false });
    const g = makeGrower(e, 200);
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    let count = countByOrigin(e.getState()).naturalApples;
    expect(count).toBe(15);
    while (g.len < 280) {
      const { eaten } = g.grow();
      const now = countByOrigin(e.getState()).naturalApples;
      // diminuir só por consumo — nunca remoção
      expect(now).toBeGreaterThanOrEqual(count - eaten);
      // nunca repõe acima da quantidade ideal
      const ideal = curveApples(DEFAULT_APPLE_CURVE, g.len / 400);
      if (now > count - eaten) expect(now).toBeLessThanOrEqual(Math.max(ideal, 1));
      count = now;
    }
  });

  it('transição 69% → 70% sem desaparecimento de maçãs', () => {
    const e = createGame({ seed: 4, specialEventsEnabled: false });
    const g = makeGrower(e, 274); // 68,5%
    const s = mutable(e);
    // excesso artificial de maçãs naturais antes da transição
    const order = buildHamiltonianCycle(e.grid)!.order;
    for (const c of order.slice(320, 326)) {
      s.apples.add(c);
      s.appleOrigin.set(c, 'natural');
    }
    const before = countByOrigin(s).naturalApples;
    while (g.len < 284) g.grow(); // atravessa 70% sem comer nenhuma (estão longe)
    expect(s.endgameActive).toBe(true);
    expect(countByOrigin(s).naturalApples).toBe(before); // nenhuma sumiu
  });
});

describe('fase final (≥ 70%)', () => {
  it('excedentes são aguardados; a última consumida é reposta na hora, livre e acessível', () => {
    const e = createGame({ seed: 5, specialEventsEnabled: false });
    const g = makeGrower(e, 290);
    const s = mutable(e);
    const order = buildHamiltonianCycle(e.grid)!.order;
    const extra = order.slice(290, 293); // 3 maçãs logo à frente
    for (const c of extra) {
      s.apples.add(c);
      s.appleOrigin.set(c, 'natural');
    }
    g.grow(); // come a 1ª (excedente): sem reposição
    expect(countByOrigin(s).naturalApples).toBe(2);
    g.grow(); // come a 2ª
    expect(countByOrigin(s).naturalApples).toBe(1);
    g.grow(); // come a última → nasce outra imediatamente
    const naturals = [...s.apples].filter((c) => s.appleOrigin.get(c) === 'natural');
    expect(naturals).toHaveLength(1);
    expect(reachability(s, e.grid).dist[naturals[0]]).toBeGreaterThan(0);
  });

  it('presentes aceleram o crescimento sem sofrer o limite', () => {
    const e = createGame({ seed: 6, specialEventsEnabled: false, ...INSTANT });
    makeGrower(e, 300);
    spawnNatural(mutable(e), e.grid, new Rng(1), cfg(e), true);
    for (const n of [3, 30, 90]) e.dispatch({ type: 'ADD_APPLES', count: n });
    const s = e.getState();
    const c = countByOrigin(s);
    expect(c.naturalApples).toBe(1);
    expect(c.giftApples + s.queue.length).toBe(123);
    spawnNatural(mutable(e), e.grid, new Rng(2), cfg(e), false);
    expect(countByOrigin(e.getState()).giftApples).toBe(c.giftApples);
  });

  it('maçã dourada após os 70%: gera as 5 maçãs especiais sem afetar a natural', () => {
    const e = createGame({ seed: 7, ...INSTANT });
    makeGrower(e, 300);
    const s = mutable(e);
    spawnNatural(s, e.grid, new Rng(1), cfg(e), true);
    const order = buildHamiltonianCycle(e.grid)!.order;
    s.special = { cell: order[300], kind: 'GOLDEN_APPLE', spawnedTick: 0 };
    s.apples.delete(order[300]);
    s.appleOrigin.delete(order[300]);
    e.step(e.grid.direction(s.snake[0], order[300]));
    const c = countByOrigin(e.getState());
    expect(c.specialApples).toBe(5);
    expect(c.naturalApples).toBe(1);
  });
});

describe('redução do comprimento por bombas', () => {
  it('abaixo de 70% a reposição volta aos poucos (1 maçã a cada N passos), sem rajadas', () => {
    const e = createGame({ seed: 8, specialEventsEnabled: false, naturalRestoreIntervalTicks: 4 });
    const g = makeGrower(e, 290);
    void g;
    const s = mutable(e);
    spawnNatural(s, e.grid, new Rng(1), cfg(e), true);
    expect(countByOrigin(s).naturalApples).toBe(1);
    s.snake = s.snake.slice(0, 236); // encolheu para 59% → ideal ≈ 7
    const rng = new Rng(3);
    const counts: number[] = [];
    for (let t = 1; t <= 40; t++) {
      s.tick++;
      spawnNatural(s, e.grid, rng, cfg(e), false);
      counts.push(countByOrigin(s).naturalApples);
    }
    for (let i = 1; i < counts.length; i++) expect(counts[i] - counts[i - 1]).toBeLessThanOrEqual(1);
    expect(counts[3]).toBeLessThanOrEqual(2); // nada de 6 maçãs de uma vez
    expect(counts[counts.length - 1]).toBe(curveApples(DEFAULT_APPLE_CURVE, 236 / 400));
    expect(s.endgameActive).toBe(false);
  });
});

describe('partida real (relógio do motor)', () => {
  it('nenhuma maçã natural some sem ser comida, do início até a fase final', () => {
    const e = createGame({ seed: 2, ...INSTANT, specialEventsEnabled: false });
    let eatenNatural = 0;
    e.events.on((ev: GameEvent) => {
      if (ev.type === 'appleEaten' && ev.origin === 'natural') eatenNatural++;
    });
    let prev = countByOrigin(e.getState()).naturalApples;
    let vanished = 0;
    let passed70 = false;
    for (let i = 0; i < 200_000 && e.getState().phase === 'running'; i++) {
      eatenNatural = 0;
      e.update(1000 / 12);
      const now = countByOrigin(e.getState()).naturalApples;
      if (now < prev - eatenNatural) vanished += prev - eatenNatural - now;
      prev = now;
      if (e.getState().snake.length >= 290) passed70 = true;
      if (passed70 && e.getState().snake.length >= 300) break;
    }
    expect(passed70).toBe(true);
    expect(vanished).toBe(0);
  }, 120_000);
});
