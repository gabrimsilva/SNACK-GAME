import type { Grid } from '../engine/grid';
import type { Cell } from '../engine/types';

export interface HamiltonianCycle {
  /** order[k] = célula na posição k do ciclo. */
  order: Cell[];
  /** position[cell] = posição da célula no ciclo. */
  position: Int32Array;
  length: number;
}

/**
 * Constrói um ciclo Hamiltoniano em "serpentina":
 * linha 0 da esquerda para a direita, zigue-zague nas colunas 1..W-1
 * e retorno pela coluna 0. Requer altura par (ou largura par, via
 * transposição). Retorna null quando não existe ciclo (ambos ímpares).
 */
export function buildHamiltonianCycle(grid: Grid): HamiltonianCycle | null {
  const { width: w, height: h } = grid;
  if (w < 2 || h < 2) return null;

  let coords: Array<[number, number]>;
  if (h % 2 === 0) coords = serpentine(w, h);
  else if (w % 2 === 0) coords = serpentine(h, w).map(([x, y]) => [y, x]);
  else return null;

  const order = coords.map(([x, y]) => grid.idx(x, y));
  const position = new Int32Array(grid.size).fill(-1);
  order.forEach((c, k) => (position[c] = k));
  return { order, position, length: order.length };
}

function serpentine(w: number, h: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let x = 0; x < w; x++) out.push([x, 0]);
  for (let y = 1; y < h; y++) {
    if (y % 2 === 1) for (let x = w - 1; x >= 1; x--) out.push([x, y]);
    else for (let x = 1; x < w; x++) out.push([x, y]);
  }
  for (let y = h - 1; y >= 1; y--) out.push([0, y]);
  return out;
}

/** Distância percorrida no ciclo indo de `from` até `to` (sempre para frente). */
export function cycleDistance(cycle: HamiltonianCycle, from: Cell, to: Cell): number {
  const n = cycle.length;
  return (cycle.position[to] - cycle.position[from] + n) % n;
}

export function cycleSuccessor(cycle: HamiltonianCycle, c: Cell): Cell {
  return cycle.order[(cycle.position[c] + 1) % cycle.length];
}

/** Valida a propriedade do ciclo (usado nos testes). */
export function isValidCycle(grid: Grid, cycle: HamiltonianCycle): boolean {
  if (cycle.length !== grid.size) return false;
  const seen = new Set(cycle.order);
  if (seen.size !== grid.size) return false;
  for (let k = 0; k < cycle.length; k++) {
    const a = cycle.order[k];
    const b = cycle.order[(k + 1) % cycle.length];
    if (grid.manhattan(a, b) !== 1) return false;
  }
  return true;
}

/**
 * O corpo está "ordenado no ciclo" quando, da cauda até a cabeça,
 * as posições avançam estritamente e cobrem menos de uma volta.
 * Nesse estado todas as células à frente da cabeça (até a cauda)
 * estão livres e seguir o ciclo é garantidamente seguro sem bombas.
 */
export function isBodyCycleOrdered(cycle: HamiltonianCycle, snake: readonly Cell[]): boolean {
  for (const c of snake) if (cycle.position[c] < 0) return false; // fora de ciclo parcial
  if (snake.length <= 1) return true;
  let total = 0;
  for (let i = snake.length - 1; i >= 1; i--) {
    const d = cycleDistance(cycle, snake[i], snake[i - 1]);
    if (d === 0) return false;
    total += d;
    if (total >= cycle.length) return false;
  }
  return true;
}

/**
 * Prefixo ordenado do corpo: K segmentos a partir da cabeça estão no ciclo e
 * em ordem crescente; o restante (sufixo, perto da cauda) precisa estar FORA
 * do ciclo — são segmentos "de saída", que vão se soltar. Retorna K (= tamanho
 * do corpo no caso normal) ou 0 se o ciclo não serve para este corpo.
 */
export function orderedPrefix(cycle: HamiltonianCycle, snake: readonly Cell[]): number {
  const len = snake.length;
  if (len === 0 || cycle.position[snake[0]] < 0) return 0;
  let k = 1;
  let total = 0;
  for (let i = 1; i < len; i++) {
    if (cycle.position[snake[i]] < 0) break;
    const d = cycleDistance(cycle, snake[i], snake[i - 1]);
    if (d === 0) break;
    total += d;
    if (total >= cycle.length) break;
    k = i + 1;
  }
  for (let i = k; i < len; i++) if (cycle.position[snake[i]] >= 0) return 0;
  return k;
}

/** Cria a estrutura de ciclo a partir de uma ordem de células. */
export function cycleFromOrder(grid: Grid, order: Cell[]): HamiltonianCycle {
  const position = new Int32Array(grid.size).fill(-1);
  order.forEach((c, k) => (position[c] = k));
  return { order, position, length: order.length };
}

/**
 * Ciclo Hamiltoniano aleatório "em labirinto" (requer largura e altura pares):
 * 1. sorteia uma árvore geradora (Prim aleatório) sobre a grade de blocos 2x2;
 * 2. contorna a árvore: cada bloco é um anel de 4 células e cada aresta da
 *    árvore "abre" os anéis vizinhos e os costura.
 * O resultado tem corredores sinuosos, curvas em U e S — muito diferente da
 * serpentina fixa — e muda a cada partida. Orientação também é sorteada.
 */
export function buildRandomHamiltonianCycle(
  grid: Grid,
  random: () => number,
  /**
   * 0..1 — tendência da árvore a seguir em frente (corredores mais longos e
   * retos). 0 = Prim aleatório (comportamento anterior).
   */
  straightness = 0,
): HamiltonianCycle | null {
  const { width: w, height: h } = grid;
  if (w < 2 || h < 2 || w % 2 !== 0 || h % 2 !== 0) return null;
  const bw = w / 2;
  const bh = h / 2;
  const nb = bw * bh;

  // Prim aleatório: right[b] / down[b] indicam aresta da árvore.
  const right = new Uint8Array(nb);
  const down = new Uint8Array(nb);
  const inTree = new Uint8Array(nb);
  const frontier: Array<[number, number]> = []; // [de, para]
  const addFrontier = (b: number) => {
    const bx = b % bw;
    const by = Math.floor(b / bw);
    if (bx > 0) frontier.push([b, b - 1]);
    if (bx < bw - 1) frontier.push([b, b + 1]);
    if (by > 0) frontier.push([b, b - bw]);
    if (by < bh - 1) frontier.push([b, b + bw]);
  };
  const start = Math.floor(random() * nb);
  inTree[start] = 1;
  const join = (from: number, to: number) => {
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    if (b - a === 1) right[a] = 1;
    else down[a] = 1;
  };
  if (straightness > 0) {
    // "Growing tree" com viés de continuidade: a partir do bloco mais recente,
    // segue na mesma direção com probabilidade `straightness`.
    const active: number[] = [start];
    const dirIn = new Int8Array(nb).fill(-1);
    const step = (b: number, d: number): number => {
      const bx = b % bw;
      const by = Math.floor(b / bw);
      if (d === 0) return by > 0 ? b - bw : -1;
      if (d === 1) return bx < bw - 1 ? b + 1 : -1;
      if (d === 2) return by < bh - 1 ? b + bw : -1;
      return bx > 0 ? b - 1 : -1;
    };
    while (active.length > 0) {
      const idx = random() < 0.85 ? active.length - 1 : Math.floor(random() * active.length);
      const b = active[idx];
      const options: number[] = [];
      for (let d = 0; d < 4; d++) {
        const nbk = step(b, d);
        if (nbk >= 0 && !inTree[nbk]) options.push(d);
      }
      if (options.length === 0) {
        active.splice(idx, 1);
        continue;
      }
      let d = options[Math.floor(random() * options.length)];
      if (dirIn[b] >= 0 && options.includes(dirIn[b]) && random() < straightness) d = dirIn[b];
      const to = step(b, d);
      inTree[to] = 1;
      dirIn[to] = d;
      join(b, to);
      active.push(to);
    }
  } else addFrontier(start);
  while (frontier.length > 0) {
    const k = Math.floor(random() * frontier.length);
    const [from, to] = frontier[k];
    frontier[k] = frontier[frontier.length - 1];
    frontier.pop();
    if (inTree[to]) continue;
    inTree[to] = 1;
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    if (b - a === 1) right[a] = 1;
    else down[a] = 1;
    addFrontier(to);
  }

  // Arestas do ciclo na grade completa (cada célula termina com grau 2).
  const adj: Cell[][] = Array.from({ length: grid.size }, () => []);
  const link = (p: Cell, q: Cell) => {
    adj[p].push(q);
    adj[q].push(p);
  };
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const b = by * bw + bx;
      const x = bx * 2;
      const y = by * 2;
      const tl = grid.idx(x, y);
      const tr = grid.idx(x + 1, y);
      const br = grid.idx(x + 1, y + 1);
      const bl = grid.idx(x, y + 1);
      const hasLeft = bx > 0 && right[b - 1] === 1;
      const hasUp = by > 0 && down[b - bw] === 1;
      if (!hasUp) link(tl, tr);
      if (!right[b]) link(tr, br);
      if (!down[b]) link(bl, br);
      if (!hasLeft) link(tl, bl);
      if (right[b]) {
        link(tr, grid.idx(x + 2, y));
        link(br, grid.idx(x + 2, y + 1));
      }
      if (down[b]) {
        link(bl, grid.idx(x, y + 2));
        link(br, grid.idx(x + 1, y + 2));
      }
    }
  }

  // Percorre o ciclo.
  const order: Cell[] = [];
  let prev = -1;
  let cur = 0;
  for (let i = 0; i < grid.size; i++) {
    order.push(cur);
    const [p, q] = adj[cur];
    const next = p !== prev ? p : q;
    prev = cur;
    cur = next;
  }
  if (cur !== 0 || new Set(order).size !== grid.size) return null; // salvaguarda
  if (random() < 0.5) order.reverse();
  return cycleFromOrder(grid, order);
}
