import type { Grid } from '../engine/grid';
import type { Cell } from '../engine/types';

/**
 * Conta as células alcançáveis a partir de `start` (inclusive),
 * sem atravessar células bloqueadas. `limit` permite interromper cedo.
 */
export function floodFillCount(
  grid: Grid,
  start: Cell,
  blocked: Uint8Array,
  limit = Infinity,
): number {
  const seen = new Uint8Array(grid.size);
  const stack: Cell[] = [start];
  seen[start] = 1;
  let count = 0;
  while (stack.length > 0) {
    const c = stack.pop()!;
    count++;
    if (count >= limit) return count;
    for (const n of grid.neighbors(c)) {
      if (!seen[n] && !blocked[n]) {
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  return count;
}

/** Distância BFS de `start` até `target`, ou -1 se inalcançável. */
export function bfsDistance(
  grid: Grid,
  start: Cell,
  target: Cell,
  blocked: Uint8Array,
): number {
  if (start === target) return 0;
  const dist = new Int32Array(grid.size).fill(-1);
  const queue = new Int32Array(grid.size);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  dist[start] = 0;
  while (head < tail) {
    const c = queue[head++];
    for (const n of grid.neighbors(c)) {
      if (dist[n] !== -1) continue;
      if (n === target) return dist[c] + 1;
      if (blocked[n]) continue;
      dist[n] = dist[c] + 1;
      queue[tail++] = n;
    }
  }
  return -1;
}
