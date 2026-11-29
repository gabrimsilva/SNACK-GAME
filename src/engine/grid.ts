import type { Cell, Direction } from './types';

const DIRS: readonly Direction[] = ['up', 'right', 'down', 'left'];

/** Utilitário de geometria do tabuleiro com vizinhanças pré-calculadas. */
export class Grid {
  readonly size: number;
  private readonly neighborCache: Cell[][];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.size = width * height;
    this.neighborCache = [];
    for (let i = 0; i < this.size; i++) {
      const list: Cell[] = [];
      for (const d of DIRS) {
        const n = this.move(i, d);
        if (n !== null) list.push(n);
      }
      this.neighborCache.push(list);
    }
  }

  x(c: Cell): number {
    return c % this.width;
  }

  y(c: Cell): number {
    return Math.floor(c / this.width);
  }

  idx(x: number, y: number): Cell {
    return y * this.width + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Célula vizinha na direção informada, ou null se sair do tabuleiro. */
  move(c: Cell, d: Direction): Cell | null {
    let x = this.x(c);
    let y = this.y(c);
    if (d === 'up') y--;
    else if (d === 'down') y++;
    else if (d === 'left') x--;
    else x++;
    return this.inBounds(x, y) ? this.idx(x, y) : null;
  }

  neighbors(c: Cell): readonly Cell[] {
    return this.neighborCache[c];
  }

  /** Direção entre duas células adjacentes. */
  direction(from: Cell, to: Cell): Direction {
    const dx = this.x(to) - this.x(from);
    const dy = this.y(to) - this.y(from);
    if (Math.abs(dx) + Math.abs(dy) !== 1) {
      throw new Error(`Células não adjacentes: ${from} -> ${to}`);
    }
    if (dx === 1) return 'right';
    if (dx === -1) return 'left';
    return dy === 1 ? 'down' : 'up';
  }

  manhattan(a: Cell, b: Cell): number {
    return Math.abs(this.x(a) - this.x(b)) + Math.abs(this.y(a) - this.y(b));
  }
}

const gridCache = new Map<string, Grid>();

/** Grids são imutáveis, então podem ser compartilhados. */
export function getGrid(width: number, height: number): Grid {
  const key = `${width}x${height}`;
  let g = gridCache.get(key);
  if (!g) {
    g = new Grid(width, height);
    gridCache.set(key, g);
  }
  return g;
}
