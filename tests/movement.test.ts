/**
 * v1.4 — refinamento do movimento: reta segura preferida em espaço aberto,
 * curvas com objetivo (maçã próxima, espaço limitado), aleatoriedade sutil.
 */
import { describe, expect, it } from 'vitest';
import { buildRandomHamiltonianCycle, isValidCycle } from '../src/ai/hamiltonian';
import { getGrid } from '../src/engine/grid';
import { Rng } from '../src/engine/rng';
import { createGame } from '../src/game';
import { runGame, summarize } from '../scripts/simLib';
import { INSTANT, setScene } from './helpers';

const OLD_STYLE = { straightPreference: 0, cycleStraightness: 0, nearAppleRadius: 0 };

/** Comprimento médio das retas (passos seguidos na mesma direção). */
function meanRun(dirs: string[]): number {
  let runs = 0;
  let total = 0;
  let cur = 1;
  for (let i = 1; i < dirs.length; i++) {
    if (dirs[i] === dirs[i - 1]) cur++;
    else {
      runs++;
      total += cur;
      cur = 1;
    }
  }
  return runs ? total / runs : dirs.length;
}

function earlyDirs(seed: number, ai: object, steps: number): string[] {
  const e = createGame({ seed, ...INSTANT }, ai);
  e.update(1);
  const out: string[] = [];
  for (let i = 0; i < steps * 2 && out.length < steps && e.getState().phase === 'running'; i++) {
    const t = e.getState().tick;
    e.update(1000 / 12);
    if (e.getState().tick !== t && e.getState().lastDecision) out.push(e.getState().lastDecision!.direction);
  }
  return out;
}

describe('preferência por linha reta segura', () => {
  it('ciclo-guia com corredores mais retos continua válido', () => {
    const g = getGrid(20, 20);
    const rng = new Rng(9);
    for (let i = 0; i < 50; i++) expect(isValidCycle(g, buildRandomHamiltonianCycle(g, () => rng.next(), 0.6)!)).toBe(true);
  });

  it('em espaço aberto, retas mais longas e menos curvas sem objetivo', () => {
    let newRun = 0;
    let oldRun = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      newRun += meanRun(earlyDirs(seed, {}, 600));
      oldRun += meanRun(earlyDirs(seed, OLD_STYLE, 600));
    }
    expect(newRun / 5).toBeGreaterThan((oldRun / 5) * 1.2);
  }, 30_000); // pesado: na suíte completa disputa CPU com as simulações

  it('maçã próxima: vai pelo caminho mais curto (curva com objetivo)', () => {
    // 7x7 (dimensão ímpar → modo livre): maçã 2 acima e 2 à direita da cabeça.
    const e = createGame({ seed: 1, width: 7, height: 7, naturalSpawn: false, specialEventsEnabled: false, minApples: 0 });
    setScene(e, { snake: [[3, 4], [2, 4], [1, 4]], apples: [[5, 2]] });
    let steps = 0;
    while (e.getState().roundApples === 0 && steps < 20) {
      e.step();
      steps++;
    }
    expect(e.getState().roundApples).toBe(1);
    expect(steps).toBe(4); // distância de Manhattan: nenhum passo desperdiçado
  });
});

describe('inteligência preservada', () => {
  it('10 partidas completas: vitória, zero colisões, sem laços sem progresso', () => {
    const s = summarize(Array.from({ length: 10 }, (_, i) => runGame(i + 1)));
    expect(s.wins).toBe(10);
    expect(s.collisions).toBe(0);
    expect(s.stalls).toBe(0);
    expect(s.loopsDetected).toBe(s.loopsRecovered);
    expect(s.avgVariety).toBeGreaterThan(0.5); // ainda há zigue-zagues/espirais
  }, 300_000);
});
