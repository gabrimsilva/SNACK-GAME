/**
 * Simulação headless com métricas detalhadas (usada pelo relatório
 * `npm run sim` e pelos testes automatizados).
 */
import type { SnakeAIOptions } from '../src/ai/SnakeAI';
import type { GameEngine } from '../src/engine/GameEngine';
import type { Direction, EndReason, GameConfig } from '../src/engine/types';
import { createGameWithAI } from '../src/game';

export interface GameMetrics {
  seed: number;
  result: EndReason | 'timeout';
  steps: number;
  apples: number;
  bombs: number;
  specials: number;
  finalLength: number;
  maxHunger: number;
  turnRate: number;
  /** Entropia normalizada (0..1) dos padrões de 4 giros relativos. */
  variety: number;
  coverage: number;
  strictCycleRate: number;
  loopsDetected: number;
  loopsRecovered: number;
  modes: Record<string, number>;
  /** Passos e mortes por fase de ocupação (0..4). */
  phaseSteps: number[];
  phaseDeaths: number[];
}

export interface SimOptions {
  config?: Partial<GameConfig>;
  ai?: Partial<SnakeAIOptions>;
  maxSteps?: number;
  /** Ação externa por passo (ex.: presentes simulados). */
  onTick?: (engine: GameEngine, t: number) => void;
  /** Prepara o cenário depois da criação. */
  setup?: (engine: GameEngine) => void;
}

const PHASES = [0.25, 0.5, 0.75, 0.9, 1.01];
const phaseOf = (occ: number) => PHASES.findIndex((p) => occ < p);

/** Telas de transição zeradas: a simulação começa a jogar imediatamente. */
export const INSTANT_FLOW: Partial<GameConfig> = {
  readyMs: 0,
  countdownFrom: 0,
  countdownStepMs: 0,
  goMs: 0,
  endHoldMs: 0,
  resultsMs: 0,
  restartingMs: 0,
};

/**
 * Joga uma partida completa pelo relógio real do motor (`update(dt)`), como na
 * interface: cronômetro da rodada, eventos especiais e passos avançam juntos.
 */
export function runGame(seed: number, opts: SimOptions = {}): GameMetrics {
  const { engine, ai } = createGameWithAI({ seed, ...INSTANT_FLOW, ...opts.config }, opts.ai);
  opts.setup?.(engine);
  const size = engine.grid.size;
  const visited = new Uint8Array(size);
  const dirs: Direction[] = [];
  let maxHunger = 0;
  let apples = 0;
  let bombs = 0;
  let specials = 0;
  const phaseSteps = [0, 0, 0, 0, 0];
  const phaseDeaths = [0, 0, 0, 0, 0];
  engine.events.on((e) => {
    if (e.type === 'appleEaten') apples++;
    if (e.type === 'bombEaten') bombs++;
    if (e.type === 'specialConsumed') specials++;
  });
  const maxSteps = opts.maxSteps ?? 200_000;
  const dt = 1000 / engine.getConfig().ticksPerSecond;
  let t = 0;
  let guard = 0;
  // Avança o relógio até a cobra começar a jogar (READY/COUNTDOWN zerados).
  while (engine.getState().flow !== 'PLAYING' && guard++ < 10) engine.update(1);
  const round = engine.getState().stats.rounds;
  while (engine.getState().phase === 'running' && engine.getState().stats.rounds === round && t < maxSteps) {
    const before = engine.getState().tick;
    const phase = phaseOf(engine.getState().snake.length / size);
    engine.update(dt);
    const s = engine.getState();
    if (s.stats.rounds !== round) break;
    if (s.tick === before) continue; // acumulador ainda não completou um passo
    t = s.tick;
    opts.onTick?.(engine, t);
    phaseSteps[phase]++;
    const d = s.lastDecision?.direction;
    if (d) dirs.push(d);
    visited[s.snake[0]] = 1;
    maxHunger = Math.max(maxHunger, s.ticksSinceApple);
    if (s.phase === 'lost') phaseDeaths[phase]++;
  }
  const s = engine.getState();
  const st = ai.stats;
  let turns = 0;
  for (let i = 1; i < dirs.length; i++) if (dirs[i] !== dirs[i - 1]) turns++;
  return {
    seed,
    result: s.phase === 'running' ? 'timeout' : (s.endReason as EndReason),
    steps: t,
    apples,
    bombs,
    specials,
    finalLength: s.snake.length,
    maxHunger,
    turnRate: dirs.length > 1 ? turns / (dirs.length - 1) : 0,
    variety: patternEntropy(dirs, 4),
    coverage: visited.reduce((a, b) => a + b, 0) / size,
    strictCycleRate: st.decisions ? st.strictCycle / st.decisions : 0,
    loopsDetected: st.loopsDetected,
    loopsRecovered: st.loopsRecovered,
    modes: st.modes,
    phaseSteps,
    phaseDeaths,
  };
}

/** Entropia normalizada das sequências de giros relativos (reto/direita/esquerda) de tamanho k. */
export function patternEntropy(dirs: Direction[], k: number): number {
  const order: Direction[] = ['up', 'right', 'down', 'left'];
  const rel: number[] = [];
  for (let i = 1; i < dirs.length; i++) {
    const delta = (order.indexOf(dirs[i]) - order.indexOf(dirs[i - 1]) + 4) % 4;
    rel.push(delta === 0 ? 0 : delta === 1 ? 1 : 2);
  }
  const counts = new Map<string, number>();
  for (let i = 0; i + k <= rel.length; i++) {
    const key = rel.slice(i, i + k).join('');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  let h = 0;
  for (const c of counts.values()) {
    const p = c / total;
    h -= p * Math.log2(p);
  }
  return h / Math.log2(3 ** k);
}

export interface Summary {
  games: number;
  wins: number;
  collisions: number;
  stalls: number;
  timeouts: number;
  winRate: number;
  avgApples: number;
  avgBombs: number;
  avgSpecials: number;
  avgSteps: number;
  avgMinutesAt12tps: number;
  maxHunger: number;
  avgTurnRate: number;
  avgVariety: number;
  avgCoverage: number;
  avgStrictCycle: number;
  loopsDetected: number;
  loopsRecovered: number;
  phaseSteps: number[];
  phaseDeaths: number[];
  failures: GameMetrics[];
}

export function summarize(all: GameMetrics[]): Summary {
  const n = all.length;
  const avg = (f: (m: GameMetrics) => number) => all.reduce((a, m) => a + f(m), 0) / Math.max(1, n);
  const sumArr = (f: (m: GameMetrics) => number[]) =>
    all.reduce((acc, m) => acc.map((v, i) => v + f(m)[i]), [0, 0, 0, 0, 0]);
  const wins = all.filter((m) => m.result === 'victory').length;
  return {
    games: n,
    wins,
    collisions: all.filter((m) => m.result === 'wall' || m.result === 'self').length,
    stalls: all.filter((m) => m.result === 'stalled').length,
    timeouts: all.filter((m) => m.result === 'timeout').length,
    winRate: wins / Math.max(1, n),
    avgApples: avg((m) => m.apples),
    avgBombs: avg((m) => m.bombs),
    avgSpecials: avg((m) => m.specials),
    avgSteps: avg((m) => m.steps),
    avgMinutesAt12tps: avg((m) => m.steps) / 12 / 60,
    maxHunger: Math.max(...all.map((m) => m.maxHunger)),
    avgTurnRate: avg((m) => m.turnRate),
    avgVariety: avg((m) => m.variety),
    avgCoverage: avg((m) => m.coverage),
    avgStrictCycle: avg((m) => m.strictCycleRate),
    loopsDetected: all.reduce((a, m) => a + m.loopsDetected, 0),
    loopsRecovered: all.reduce((a, m) => a + m.loopsRecovered, 0),
    phaseSteps: sumArr((m) => m.phaseSteps),
    phaseDeaths: sumArr((m) => m.phaseDeaths),
    failures: all.filter((m) => m.result !== 'victory'),
  };
}
