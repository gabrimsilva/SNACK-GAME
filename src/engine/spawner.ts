import type { Grid } from './grid';
import type { Rng } from './rng';
import type { Cell, GameState, ItemKind, ItemOrigin } from './types';

/** Células sem cobra, maçã, bomba ou item especial. */
export function freeCells(state: GameState, grid: Grid): Cell[] {
  const occupied = new Uint8Array(grid.size);
  for (const c of state.snake) occupied[c] = 1;
  for (const c of state.apples) occupied[c] = 1;
  for (const c of state.bombs.keys()) occupied[c] = 1;
  if (state.special) occupied[state.special.cell] = 1;
  const out: Cell[] = [];
  for (let i = 0; i < grid.size; i++) if (!occupied[i]) out.push(i);
  return out;
}

export function shuffleInPlace<T>(list: T[], rng: Rng): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function enqueueItems(state: GameState, kind: ItemKind, count: number): void {
  const n = Math.max(0, Math.floor(count));
  for (let i = 0; i < n; i++) state.queue.push(kind);
}

export function placeApple(state: GameState, cell: Cell, origin: ItemOrigin): void {
  state.apples.add(cell);
  state.appleOrigin.set(cell, origin);
}

export function removeApple(state: GameState, cell: Cell): ItemOrigin {
  const origin = state.appleOrigin.get(cell) ?? 'gift';
  state.apples.delete(cell);
  state.appleOrigin.delete(cell);
  return origin;
}

export function placeBomb(state: GameState, cell: Cell, ttl: number, origin: ItemOrigin): void {
  state.bombs.set(cell, { cell, ttl: ttl > 0 ? ttl : Infinity, origin });
}

export interface BombRules {
  safeRadius: number;
  fair: boolean;
}

/**
 * Uma célula aceita bomba se: está longe da cabeça, não fecha todas as
 * saídas imediatas da cabeça e (modo justo) não isola a cabeça da cauda.
 */
export function bombCellAllowed(state: GameState, grid: Grid, cell: Cell, rules: BombRules): boolean {
  const head = state.snake[0];
  if (grid.manhattan(cell, head) <= rules.safeRadius) return false;
  if (blocksAllExits(state, grid, cell)) return false;
  if (rules.fair && wouldIsolateTail(state, grid, cell)) return false;
  return true;
}

/** Verdadeiro se uma bomba em `cell` deixaria a cabeça sem nenhum movimento legal. */
export function blocksAllExits(state: GameState, grid: Grid, cell: Cell): boolean {
  const snake = state.snake;
  const head = snake[0];
  const tail = snake[snake.length - 1];
  for (const n of grid.neighbors(head)) {
    if (n === cell || state.bombs.has(n)) continue;
    const isBody = snake.includes(n) && !(n === tail && snake.length > 1 && !state.apples.has(n));
    if (!isBody) return false;
  }
  return true;
}

export interface DrainResult {
  apples: number;
  bombs: number;
}

/**
 * Tenta posicionar os PRESENTES da fila (FIFO). Itens sem célula válida
 * permanecem na fila, preservando a ordem, até surgir espaço.
 */
export function drainQueue(
  state: GameState,
  grid: Grid,
  rng: Rng,
  bombLifetime: number,
  bombSafeRadius: number,
  fairBombs = false,
): DrainResult {
  const result: DrainResult = { apples: 0, bombs: 0 };
  if (state.queue.length === 0) return result;

  const free = freeCells(state, grid);
  if (free.length === 0) return result;
  shuffleInPlace(free, rng);

  const used = new Uint8Array(grid.size);
  const rules: BombRules = { safeRadius: bombSafeRadius, fair: fairBombs };
  let applePtr = 0;
  let bombPtr = 0;
  let remainingFree = free.length;
  const remaining: ItemKind[] = [];

  for (const kind of state.queue) {
    if (remainingFree === 0) {
      remaining.push(kind);
      continue;
    }
    if (kind === 'apple') {
      while (applePtr < free.length && used[free[applePtr]]) applePtr++;
      if (applePtr >= free.length) {
        remaining.push(kind);
        continue;
      }
      const c = free[applePtr];
      used[c] = 1;
      remainingFree--;
      placeApple(state, c, 'gift');
      result.apples++;
    } else {
      while (
        bombPtr < free.length &&
        (used[free[bombPtr]] || !bombCellAllowed(state, grid, free[bombPtr], rules))
      ) {
        bombPtr++;
      }
      if (bombPtr >= free.length) {
        remaining.push(kind);
        continue;
      }
      const c = free[bombPtr];
      used[c] = 1;
      remainingFree--;
      placeBomb(state, c, bombLifetime, 'gift');
      result.bombs++;
    }
  }

  state.queue = remaining;
  return result;
}

/**
 * Regra de justiça: verdadeiro se uma bomba em `cell` cortaria todo caminho
 * da cabeça até a cauda (o corpo, exceto a cauda, e as bombas bloqueiam).
 */
export function wouldIsolateTail(state: GameState, grid: Grid, cell: Cell): boolean {
  const snake = state.snake;
  if (snake.length <= 1) return false;
  const head = snake[0];
  const tail = snake[snake.length - 1];
  const blocked = new Uint8Array(grid.size);
  for (let i = 1; i < snake.length - 1; i++) blocked[snake[i]] = 1;
  for (const b of state.bombs.keys()) blocked[b] = 1;
  blocked[cell] = 1;
  const seen = new Uint8Array(grid.size);
  const stack: Cell[] = [head];
  seen[head] = 1;
  while (stack.length > 0) {
    const c = stack.pop()!;
    for (const n of grid.neighbors(c)) {
      if (n === tail) return false;
      if (!seen[n] && !blocked[n]) {
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  return true;
}

/**
 * Células livres alcançáveis pela cabeça e se alguma maçã é alcançável
 * (bombas são consumíveis, portanto atravessáveis).
 * O corpo é tratado de forma temporal: o segmento a `k` posições da cauda
 * libera a célula após `k + 1` passos (a cobra vai saindo do caminho).
 */
export function reachability(
  state: GameState,
  grid: Grid,
): { freeReachable: Cell[]; appleReachable: boolean; dist: Int32Array } {
  const snake = state.snake;
  const len = snake.length;
  const freeAt = new Int32Array(grid.size);
  for (let i = 1; i < len; i++) freeAt[snake[i]] = len - i;
  const dist = new Int32Array(grid.size).fill(-1);
  const queue = new Int32Array(grid.size);
  let qh = 0;
  let qt = 0;
  queue[qt++] = snake[0];
  dist[snake[0]] = 0;
  const freeReachable: Cell[] = [];
  let appleReachable = false;
  while (qh < qt) {
    const c = queue[qh++];
    for (const n of grid.neighbors(c)) {
      if (dist[n] !== -1) continue; // bombas são atravessáveis (v1.2)
      const d = dist[c] + 1;
      if (freeAt[n] > 0 && d < freeAt[n]) continue;
      dist[n] = d;
      if (state.apples.has(n)) appleReachable = true;
      else if (freeAt[n] === 0 && !state.bombs.has(n) && state.special?.cell !== n) freeReachable.push(n);
      queue[qt++] = n;
    }
  }
  return { freeReachable, appleReachable, dist };
}
