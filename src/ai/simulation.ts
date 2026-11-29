import type { Grid } from '../engine/grid';
import type { Cell, SizeRules, WorldView } from '../engine/types';
import { bfsDistance, floodFillCount } from './floodFill';

export const DEFAULT_SIZE_RULES: SizeRules = { growthPerApple: 1, bombShrink: 3, minLength: 3 };

/** Estado virtual mínimo usado para "imaginar" movimentos futuros. */
export interface SimState {
  snake: Cell[];
  apples: Set<Cell>;
  /** Bombas são consumíveis: atravessáveis, encolhem a cobra. */
  bombs: ReadonlySet<Cell>;
  /** Crescimento pendente. */
  growth: number;
  rules: SizeRules;
  /** Itens especiais: célula → crescimento (>0) ou encolhimento direto (<0). */
  specials: ReadonlyMap<Cell, number>;
}

const NO_SPECIALS: ReadonlyMap<Cell, number> = new Map();

/** Célula que faz a cobra crescer ao ser consumida (maçã ou maçã dourada). */
export function isGrowthCell(sim: SimState, c: Cell): boolean {
  return sim.apples.has(c) || (sim.specials.get(c) ?? 0) > 0;
}

/** Célula coletável (maçã ou qualquer item especial). */
export function isTargetCell(sim: SimState, c: Cell): boolean {
  return sim.apples.has(c) || sim.specials.has(c);
}

export function simFromWorld(world: WorldView): SimState {
  return {
    snake: [...world.snake],
    apples: new Set(world.apples),
    bombs: world.bombs,
    growth: world.pendingGrowth ?? 0,
    rules: world.rules ?? DEFAULT_SIZE_RULES,
    specials: world.specials ?? NO_SPECIALS,
  };
}

/**
 * Aplica um movimento com as MESMAS regras do motor:
 * - maçã: crescimento pendente += growthPerApple; enquanto houver crescimento
 *   pendente a cauda não anda;
 * - sem crescimento, a cauda anda antes da checagem de colisão;
 * - bomba: é consumida e a cauda encolhe `bombShrink` (até `minLength`).
 * Retorna null se o movimento for fatal (parede ou corpo).
 */
export function simulateMove(grid: Grid, sim: SimState, next: Cell): SimState | null {
  const head = sim.snake[0];
  if (grid.manhattan(head, next) !== 1) return null;
  const eats = sim.apples.has(next);
  const bomb = sim.bombs.has(next);
  const sp = sim.specials.get(next);
  let growth = sim.growth + (eats ? sim.rules.growthPerApple : 0) + (sp !== undefined && sp > 0 ? sp : 0);
  const growing = growth > 0;
  const body = growing ? sim.snake : sim.snake.slice(0, -1);
  if (body.includes(next)) return null;
  const snake = [next, ...body];
  if (growing) growth--;
  let bombs = sim.bombs;
  if (bomb) {
    const minLen = Math.max(1, sim.rules.minLength);
    for (let k = 0; k < sim.rules.bombShrink && snake.length > minLen; k++) snake.pop();
    const nb = new Set(sim.bombs);
    nb.delete(next);
    bombs = nb;
  }
  let specials = sim.specials;
  if (sp !== undefined) {
    const minLen = Math.max(1, sim.rules.minLength);
    for (let k = 0; k < -sp && snake.length > minLen; k++) snake.pop();
    const ns = new Map(sim.specials);
    ns.delete(next);
    specials = ns;
  }
  let apples = sim.apples;
  if (eats) {
    apples = new Set(sim.apples);
    apples.delete(next);
  }
  return { snake, apples, bombs, growth, rules: sim.rules, specials };
}

export function simulatePath(grid: Grid, sim: SimState, path: readonly Cell[]): SimState | null {
  let cur: SimState | null = sim;
  for (const c of path) {
    cur = simulateMove(grid, cur, c);
    if (!cur) return null;
  }
  return cur;
}

/** Máscara de bloqueio: apenas o corpo (bombas não bloqueiam). */
export function blockedMask(grid: Grid, sim: SimState, freeTail: boolean): Uint8Array {
  const mask = new Uint8Array(grid.size);
  const end = freeTail && sim.growth === 0 ? sim.snake.length - 1 : sim.snake.length;
  for (let i = 0; i < end; i++) mask[sim.snake[i]] = 1;
  return mask;
}

/**
 * Validação clássica de sobrevivência: se a cabeça alcança a cauda,
 * a cobrinha sempre pode "perseguir o próprio rabo".
 */
export function isTailReachable(grid: Grid, sim: SimState): boolean {
  if (sim.snake.length <= 1) return true;
  const head = sim.snake[0];
  const tail = sim.snake[sim.snake.length - 1];
  const mask = blockedMask(grid, sim, true);
  mask[head] = 0;
  mask[tail] = 0;
  return bfsDistance(grid, head, tail, mask) !== -1;
}

export function distanceToTail(grid: Grid, sim: SimState): number {
  if (sim.snake.length <= 1) return 0;
  const mask = blockedMask(grid, sim, true);
  mask[sim.snake[0]] = 0;
  return bfsDistance(grid, sim.snake[0], sim.snake[sim.snake.length - 1], mask);
}

/** Espaço livre alcançável a partir da cabeça (Flood Fill). */
export function reachableArea(grid: Grid, sim: SimState): number {
  const mask = blockedMask(grid, sim, true);
  mask[sim.snake[0]] = 0;
  return floodFillCount(grid, sim.snake[0], mask) - 1;
}

/**
 * Segurança futura no modo livre: a cauda é alcançável OU existe espaço
 * contíguo suficiente para todo o corpo (inclusive o crescimento pendente).
 */
export function isStateSafe(grid: Grid, sim: SimState): boolean {
  if (isTailReachable(grid, sim)) return true;
  // Sem acesso à cauda agora: seguro se a região livre alcançável dura até
  // que o primeiro segmento do corpo que faz fronteira com ela se solte
  // (o segmento a k posições da cauda libera após k+1 passos + crescimento).
  const len = sim.snake.length;
  const index = new Int32Array(grid.size).fill(-1);
  for (let i = 0; i < len; i++) index[sim.snake[i]] = i;
  const seen = new Uint8Array(grid.size);
  const head = sim.snake[0];
  const stack: Cell[] = [head];
  seen[head] = 1;
  let area = 0;
  let open = Infinity;
  while (stack.length > 0) {
    const c = stack.pop()!;
    for (const n of grid.neighbors(c)) {
      if (seen[n]) continue;
      const i = index[n];
      if (i >= 0) {
        if (i >= 2) open = Math.min(open, len - i + sim.growth);
        continue;
      }
      seen[n] = 1;
      area++;
      stack.push(n);
    }
  }
  return area >= open + 2;
}

/** Movimentos imediatamente legais (não fatais) a partir da cabeça. */
export function legalMoves(grid: Grid, sim: SimState): Cell[] {
  const head = sim.snake[0];
  const tail = sim.snake[sim.snake.length - 1];
  const out: Cell[] = [];
  for (const n of grid.neighbors(head)) {
    const eats = isGrowthCell(sim, n);
    const tailMoves = sim.snake.length > 1 && sim.growth === 0 && !eats;
    const hitsBody = sim.snake.includes(n) && !(n === tail && tailMoves);
    if (!hitsBody) out.push(n);
  }
  return out;
}
