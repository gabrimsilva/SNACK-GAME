import type { Grid } from '../engine/grid';
import type { Cell, WorldView } from '../engine/types';

export interface MonitorOptions {
  /** Passos sem comer até a urgência chegar ao máximo (0 = 1.5 × células). */
  noProgressLimit: number;
  /** 0..1 — quanto maior, mais cedo um padrão repetitivo é considerado laço. */
  loopSensitivity: number;
}

export interface MonitorStats {
  maxHunger: number;
  loopsDetected: number;
  loopsRecovered: number;
}

/**
 * Observa a partida do ponto de vista da IA:
 * - fome (passos desde o último crescimento);
 * - trajetória recente (detecção de repetição e de estados repetidos);
 * - mapa de visitas (regiões pouco exploradas);
 * - idade das maçãs (maçãs "esquecidas" há muito tempo).
 * Produz uma urgência 0..1 que aumenta a prioridade de coleta/exploração.
 */
export class ProgressMonitor {
  hunger = 0;
  inLoop = false;
  readonly stats: MonitorStats = { maxHunger: 0, loopsDetected: 0, loopsRecovered: 0 };

  private tick = 0;
  private lastLength = -1;
  private lastApples = 0;
  private lastVisit = new Int32Array(0);
  private appleSince = new Map<Cell, number>();
  private recent: Cell[] = [];
  private stateSeen = new Map<string, number>();
  private size = 0;
  /** Episódio de laço aberto (detectado e ainda sem maçã consumida). */
  private loopEpisode = false;

  constructor(private readonly opts: MonitorOptions) {}

  reset(): void {
    this.hunger = 0;
    this.inLoop = false;
    this.tick = 0;
    this.lastLength = -1;
    this.lastApples = 0;
    this.lastVisit = new Int32Array(0);
    this.appleSince.clear();
    this.recent = [];
    this.stateSeen.clear();
    this.loopEpisode = false;
  }

  get limit(): number {
    return this.opts.noProgressLimit > 0 ? this.opts.noProgressLimit : Math.round(this.size * 1.5);
  }

  /** Chamado uma vez por decisão. */
  observe(world: WorldView, grid: Grid): void {
    if (this.lastVisit.length !== grid.size) {
      this.size = grid.size;
      this.lastVisit = new Int32Array(grid.size).fill(-1_000_000);
    }
    this.tick++;
    const head = world.snake[0];
    const len = world.snake.length + world.pendingGrowth;

    // Progresso = comeu (comprimento total aumentou ou maçãs diminuíram sem bomba).
    const ate = this.lastLength >= 0 && (len > this.lastLength || world.apples.size < this.lastApples);
    if (ate || this.lastLength < 0) {
      if (this.loopEpisode) this.stats.loopsRecovered++;
      this.loopEpisode = false;
      this.hunger = 0;
      this.inLoop = false;
      this.stateSeen.clear();
    } else {
      this.hunger++;
    }
    this.lastLength = len;
    this.lastApples = world.apples.size;
    this.stats.maxHunger = Math.max(this.stats.maxHunger, this.hunger);

    this.lastVisit[head] = this.tick;
    this.recent.push(head);
    const window = this.windowSize(world.snake.length);
    while (this.recent.length > window) this.recent.shift();

    // Idade das maçãs
    for (const a of world.apples) if (!this.appleSince.has(a)) this.appleSince.set(a, this.tick);
    for (const a of this.appleSince.keys()) if (!world.apples.has(a)) this.appleSince.delete(a);

    // Estado repetido (cabeça + cauda + comprimento) sem progresso => laço.
    const key = `${head}|${world.snake[world.snake.length - 1]}|${len}`;
    const repeated = this.stateSeen.has(key);
    this.stateSeen.set(key, this.tick);
    if (this.stateSeen.size > 4 * grid.size) this.stateSeen.clear();

    const wasLoop = this.inLoop;
    const hungry = this.hunger > Math.max(20, grid.size * 0.15 * (1.2 - this.opts.loopSensitivity));
    this.inLoop = hungry && (repeated || this.repetition() > 0.75 - 0.35 * this.opts.loopSensitivity);
    if (this.inLoop && !wasLoop && !this.loopEpisode) {
      this.stats.loopsDetected++;
      this.loopEpisode = true;
    }
  }

  private windowSize(len: number): number {
    return Math.max(24, Math.min(160, len * 2));
  }

  /** Fração da trajetória recente que revisita células (0 = tudo novo). */
  repetition(): number {
    if (this.recent.length < 16) return 0;
    return 1 - new Set(this.recent).size / this.recent.length;
  }

  /** Urgência de coleta 0..1 (fome + laço detectado). */
  urgency(): number {
    const u = Math.min(1, this.hunger / Math.max(1, this.limit));
    return this.inLoop ? Math.max(u, 0.7) : u;
  }

  /** 0..1: quão "esquecida" está a célula (1 = não visitada há uma volta inteira). */
  freshness(c: Cell): number {
    return Math.min(1, (this.tick - this.lastVisit[c]) / Math.max(1, this.size));
  }

  /** Quantas vezes a célula aparece na trajetória recente. */
  recentVisits(c: Cell): number {
    let n = 0;
    for (const r of this.recent) if (r === c) n++;
    return n;
  }

  /** Maçã há mais tempo no tabuleiro. */
  oldestApple(): Cell | null {
    let best: Cell | null = null;
    let since = Infinity;
    for (const [a, t] of this.appleSince) {
      if (t < since) {
        since = t;
        best = a;
      }
    }
    return best;
  }

  appleAge(c: Cell): number {
    const t = this.appleSince.get(c);
    return t === undefined ? 0 : this.tick - t;
  }
}
