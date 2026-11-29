import type { Grid } from '../engine/grid';
import type { Cell } from '../engine/types';

export interface AStarOptions {
  /** Custo extra para pisar em células vizinhas de bombas (desvio "suave"). */
  bombProximityPenalty?: number;
  /** Limite de nós expandidos (proteção de desempenho). */
  maxExpansions?: number;
}

/** Fila de prioridade (min-heap) simples. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, val: number): void {
    const k = this.keys;
    const v = this.vals;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }

  pop(): number {
    const k = this.keys;
    const v = this.vals;
    const top = v[0];
    const lastK = k.pop()!;
    const lastV = v.pop()!;
    if (k.length > 0) {
      k[0] = lastK;
      v[0] = lastV;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * A* da cabeça até o objetivo mais próximo entre `goals`.
 *
 * Obstáculos do corpo são tratados de forma temporal: o segmento que está
 * a `k` posições da cauda (cauda = 0) libera a célula após `k + 1` passos.
 * Assim o planejador pode usar espaço que a própria cauda vai desocupar.
 *
 * Retorna o caminho (sem a célula inicial) ou null.
 */
export function aStar(
  grid: Grid,
  snake: readonly Cell[],
  bombs: ReadonlySet<Cell>,
  goals: readonly Cell[],
  options: AStarOptions = {},
): Cell[] | null {
  if (goals.length === 0 || snake.length === 0) return null;
  const start = snake[0];
  const penalty = options.bombProximityPenalty ?? 0;
  const maxExpansions = options.maxExpansions ?? grid.size * 8;

  // freeAt[c] = passo a partir do qual a célula pode ser ocupada.
  const freeAt = new Int32Array(grid.size);
  const len = snake.length;
  for (let i = 1; i < len; i++) freeAt[snake[i]] = len - i;

  const goalSet = new Uint8Array(grid.size);
  for (const g of goals) goalSet[g] = 1;
  const useHeuristic = goals.length <= 16;
  const h = (c: Cell): number => {
    if (!useHeuristic) return 0;
    let best = Infinity;
    for (const g of goals) {
      const d = grid.manhattan(c, g);
      if (d < best) best = d;
    }
    return best;
  };

  const bombAdj = new Uint8Array(grid.size);
  if (penalty > 0) {
    for (const b of bombs) for (const n of grid.neighbors(b)) bombAdj[n] = 1;
  }

  const bestCost = new Float64Array(grid.size).fill(Infinity);
  const steps = new Int32Array(grid.size);
  const parent = new Int32Array(grid.size).fill(-1);
  const closed = new Uint8Array(grid.size);
  const open = new MinHeap();

  bestCost[start] = 0;
  open.push(h(start), start);
  let expansions = 0;

  while (open.size > 0) {
    const c = open.pop();
    if (closed[c]) continue;
    closed[c] = 1;
    if (goalSet[c] && c !== start) return reconstruct(parent, c, start);
    if (++expansions > maxExpansions) break;

    const nextStep = steps[c] + 1;
    for (const n of grid.neighbors(c)) {
      if (closed[n] || bombs.has(n)) continue;
      if (freeAt[n] > 0 && nextStep < freeAt[n]) continue; // corpo ainda ocupa
      const cost = bestCost[c] + 1 + (bombAdj[n] ? penalty : 0);
      if (cost < bestCost[n]) {
        bestCost[n] = cost;
        steps[n] = nextStep;
        parent[n] = c;
        open.push(cost + h(n), n);
      }
    }
  }
  return null;
}

function reconstruct(parent: Int32Array, end: Cell, start: Cell): Cell[] {
  const path: Cell[] = [];
  let c = end;
  while (c !== start && c !== -1) {
    path.push(c);
    c = parent[c];
  }
  return path.reverse();
}
