/**
 * v1.5 — prioridade às maçãs sem perder a lógica de movimento.
 * Causa medida: maçãs novas nasciam nos "vãos" atrás da cobra (regiões que o
 * corredor seguro só libera depois que a cauda passa) e ficavam de lado.
 * Correção: as maçãs naturais nascem, aleatoriamente, só no trajeto futuro.
 */
import { describe, expect, it } from 'vitest';
import { chaseFixed, measureRaw } from '../scripts/missedApples';
import { runGame, summarize } from '../scripts/simLib';

describe('prioridade às maçãs', () => {
  it('deixa muito menos maçãs de lado e termina mais rápido, vencendo sem colisões', () => {
    const seeds = [1, 2, 3, 4];
    // configuração anterior completa (v1.4): sem trajeto futuro e sem custo de pular
    const before = measureRaw({ skipCostSteps: 0 }, seeds, { spawnOnFuturePath: false });
    const after = measureRaw({}, seeds);
    expect(after.wins).toBe(seeds.length);
    expect(after.collisions).toBe(0);
    expect(after.missesPerGame).toBeLessThan(before.missesPerGame * 0.7);
    expect(after.minutes).toBeLessThan(before.minutes);
    expect(after.stepsPerApple).toBeLessThan(before.stepsPerApple);
  }, 600_000);

  it('o jeito de se mover é preservado (mesma taxa de curvas)', () => {
    const seeds = [1, 2, 3];
    const a = summarize(seeds.map((s) => runGame(s, { config: { spawnOnFuturePath: false } })));
    const b = summarize(seeds.map((s) => runGame(s)));
    expect(Math.abs(a.avgTurnRate - b.avgTurnRate)).toBeLessThan(0.05);
  }, 600_000);
});


describe('maçã dourada acima das outras', () => {
  it.each([400, 1000])('gerada no passo %i: chega bem mais rápido e come menos maçãs comuns antes', (at) => {
    const seeds = [1, 2, 3, 4, 5, 6];
    const without = chaseFixed({ goldenPriorityBonus: 0 }, seeds, at);
    const withPriority = chaseFixed({}, seeds, at);
    expect(withPriority.n).toBe(seeds.length);
    expect(withPriority.steps).toBeLessThan(without.steps * 0.75);
    expect(withPriority.before).toBeLessThan(without.before);
  }, 600_000);

  it('gerada no passo 1500 (fase final): nasce à frente no corredor e é alcançada em poucos passos', () => {
    // Na fase final a dourada já nasce no trajeto próximo da cobra, então a
    // prioridade quase não tem o que acrescentar — o que importa é chegar logo.
    const seeds = [1, 2, 3, 4, 5, 6];
    const without = chaseFixed({ goldenPriorityBonus: 0 }, seeds, 1500);
    const withPriority = chaseFixed({}, seeds, 1500);
    expect(withPriority.n).toBe(seeds.length);
    expect(withPriority.steps).toBeLessThan(40);
    expect(withPriority.steps).toBeLessThanOrEqual(without.steps);
    expect(withPriority.before).toBeLessThanOrEqual(without.before);
  }, 600_000);
});

describe('não abandona maçãs do caminho por atalhos', () => {
  it('custo de pular maçãs: rodada mais curta e menos maçãs de lado, sem mudar as curvas', () => {
    const seeds = [1, 2, 3];
    const off = measureRaw({ skipCostSteps: 0 }, seeds);
    const on = measureRaw({}, seeds);
    expect(on.wins).toBe(seeds.length);
    expect(on.collisions).toBe(0);
    expect(on.stepsPerApple).toBeLessThan(off.stepsPerApple);
    expect(on.missesPerGame).toBeLessThan(off.missesPerGame);
    expect(on.minutes).toBeLessThan(off.minutes);
    const a = summarize(seeds.map((s) => runGame(s, { ai: { skipCostSteps: 0 } })));
    const b = summarize(seeds.map((s) => runGame(s)));
    expect(Math.abs(a.avgTurnRate - b.avgTurnRate)).toBeLessThan(0.05);
  }, 600_000);
});
