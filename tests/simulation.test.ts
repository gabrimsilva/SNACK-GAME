/**
 * Bateria de 100 simulações automatizadas (20x20, distribuição natural padrão,
 * sementes 1..100). Valida progresso real — não apenas sobrevivência.
 */
import { describe, expect, it } from 'vitest';
import { runGame, summarize, type GameMetrics } from '../scripts/simLib';

const GAMES = 100;
let games: GameMetrics[] = [];

describe(`${GAMES} simulações com sementes diferentes`, () => {
  it(
    'executa todas as partidas',
    () => {
      games = Array.from({ length: GAMES }, (_, i) => runGame(i + 1));
      expect(games).toHaveLength(GAMES);
    },
    900_000,
  );

  it('zero colisões e zero partidas travadas', () => {
    const s = summarize(games);
    expect(s.collisions).toBe(0);
    expect(s.stalls).toBe(0);
    expect(s.timeouts).toBe(0);
  });

  it('taxa de vitória ≥ 98%', () => {
    expect(summarize(games).winRate).toBeGreaterThanOrEqual(0.98);
  });

  it('progresso real: maçãs consumidas e tabuleiro coberto', () => {
    const s = summarize(games);
    expect(s.avgApples).toBeGreaterThan(397); // ao menos o necessário para encher o tabuleiro
    expect(s.avgCoverage).toBe(1);
  });

  it('nunca fica tempo demais sem comer (bem abaixo do limite de travamento)', () => {
    // Fase final: 1 maçã natural por vez — a espera é maior, mas limitada.
    expect(summarize(games).maxHunger).toBeLessThan(1600 / 2);
  });

  it('movimento natural: retas em espaço aberto, curvas com objetivo, padrões ainda variados', () => {
    const s = summarize(games);
    // v1.4: menos curvas sem objetivo (antes ~47%), mas zigue-zagues/espirais seguem presentes
    expect(s.avgTurnRate).toBeGreaterThan(0.15);
    expect(s.avgTurnRate).toBeLessThan(0.4);
    expect(s.avgVariety).toBeGreaterThan(0.5);
  });

  it('interage com bombas (consome e continua) e com os eventos especiais', () => {
    const s = summarize(games);
    expect(s.avgBombs).toBeGreaterThan(5);
    // Um evento especial a cada 4 min de jogo; com partidas de ~5 min, a média
    // fica perto de 1 por partida.
    expect(s.avgSpecials).toBeGreaterThan(0.7);
  });

  it('estável em todas as faixas de ocupação (nenhuma morte por fase)', () => {
    const s = summarize(games);
    expect(s.phaseDeaths).toEqual([0, 0, 0, 0, 0]);
    for (const steps of s.phaseSteps) expect(steps).toBeGreaterThan(0);
  });

  it('toda partida termina (fase final mais longa sem presentes, mas finita)', () => {
    const s = summarize(games);
    expect(s.timeouts).toBe(0);
    expect(s.avgMinutesAt12tps).toBeLessThan(120);
  });
});
