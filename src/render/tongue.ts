/**
 * Língua bifurcada: agendamento e curva de extensão (puros, testáveis).
 * Aparece raramente, em intervalos aleatórios, com dois "flicks" rápidos.
 */
export interface TongueOptions {
  minIntervalMs: number;
  maxIntervalMs: number;
  /** Duração de um movimento completo (dois flicks). */
  durationMs: number;
}

export const DEFAULT_TONGUE: TongueOptions = { minIntervalMs: 1400, maxIntervalMs: 4200, durationMs: 380 };

/** Extensão 0..1 em função do progresso p (0..1): dois flicks, o segundo menor. */
export function tongueExtension(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  const half = p < 0.5 ? p / 0.5 : (p - 0.5) / 0.5;
  const amp = p < 0.5 ? 1 : 0.75;
  return Math.sin(Math.PI * half) * amp;
}

export class TongueAnimator {
  private start = -Infinity;
  private nextAt: number | null = null;

  constructor(
    private readonly opts: TongueOptions = DEFAULT_TONGUE,
    private readonly random: () => number = Math.random,
  ) {}

  /** Extensão atual (0 = escondida, que é o estado na maior parte do tempo). */
  extension(now: number): number {
    if (this.nextAt === null) this.nextAt = now + this.interval();
    if (now >= this.nextAt && now - this.start > this.opts.durationMs) {
      this.start = now;
      this.nextAt = now + this.opts.durationMs + this.interval();
    }
    return tongueExtension((now - this.start) / this.opts.durationMs);
  }

  private interval(): number {
    const { minIntervalMs: a, maxIntervalMs: b } = this.opts;
    return a + this.random() * (b - a);
  }
}
