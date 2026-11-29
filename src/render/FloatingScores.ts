/**
 * Pontuação flutuante ("+125" / "-125") desenhada no canvas.
 * Independente do motor: recebe eventos com posição em células e anima por
 * tempo real. Várias animações simultâneas; nada bloqueia lógica ou render.
 */
export interface FloatingScoreOptions {
  /** Duração total da animação (ms). */
  durationMs: number;
  /** Quanto sobe, em células. */
  riseCells: number;
}

export const DEFAULT_FLOATING_OPTIONS: FloatingScoreOptions = { durationMs: 800, riseCells: 1.3 };

export interface FloatingItem {
  x: number;
  y: number;
  value: number;
  start: number;
  /** Deslocamento lateral para não sobrepor animações simultâneas. */
  jitter: number;
  /** Texto livre (ex.: "+5 🍎") e cor; sem eles, usa o valor numérico. */
  text?: string;
  color?: string;
}

export interface FloatingFrame {
  alpha: number;
  scale: number;
  /** Deslocamento vertical em células (negativo = para cima). */
  dy: number;
  done: boolean;
}

/** Curva da animação (função pura, testável). */
export function floatingFrame(elapsedMs: number, durationMs: number, riseCells: number): FloatingFrame {
  const t = Math.max(0, elapsedMs) / Math.max(1, durationMs);
  if (t >= 1) return { alpha: 0, scale: 1, dy: -riseCells, done: true };
  // Escala: 0.7 → 1.15 (pop inicial) → 1.0
  let scale: number;
  if (t < 0.15) scale = 0.7 + 0.45 * (t / 0.15);
  else if (t < 0.35) scale = 1.15 - 0.15 * ((t - 0.15) / 0.2);
  else scale = 1;
  // Opacidade: plena até 55%, depois some gradualmente
  const alpha = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
  const ease = 1 - Math.pow(1 - t, 3);
  return { alpha, scale, dy: -ease * riseCells, done: false };
}

export class FloatingScores {
  readonly items: FloatingItem[] = [];
  private seq = 0;

  constructor(public opts: FloatingScoreOptions = { ...DEFAULT_FLOATING_OPTIONS }) {}

  add(cellX: number, cellY: number, value: number, now: number): void {
    const jitter = ((this.seq++ % 3) - 1) * 0.28;
    this.items.push({ x: cellX, y: cellY, value, start: now, jitter });
    if (this.items.length > 64) this.items.shift();
  }

  /** Rótulo informativo (ex.: geração de itens por evento especial). */
  addLabel(cellX: number, cellY: number, text: string, color: string, now: number): void {
    this.items.push({ x: cellX, y: cellY - 0.7, value: 0, start: now, jitter: 0, text, color });
    if (this.items.length > 64) this.items.shift();
  }

  prune(now: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (now - this.items[i].start >= this.opts.durationMs) this.items.splice(i, 1);
    }
  }

  draw(ctx: CanvasRenderingContext2D, now: number, cs: number): void {
    this.prune(now);
    if (this.items.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const it of this.items) {
      const f = floatingFrame(now - it.start, this.opts.durationMs, this.opts.riseCells);
      if (f.done) continue;
      const px = (it.x + 0.5 + it.jitter) * cs;
      const py = (it.y - 0.15 + f.dy) * cs;
      const size = cs * 0.62 * f.scale;
      ctx.globalAlpha = f.alpha;
      ctx.font = `900 ${size}px 'Segoe UI', system-ui, sans-serif`;
      const text = it.text ?? (it.value > 0 ? `+${it.value}` : `${it.value}`);
      ctx.strokeStyle = 'rgba(18, 12, 4, 0.92)';
      ctx.lineWidth = Math.max(2, cs * 0.13);
      ctx.strokeText(text, px, py);
      ctx.fillStyle = it.color ?? (it.value >= 0 ? '#ffffff' : '#ff4b4b');
      ctx.fillText(text, px, py);
    }
    ctx.restore();
  }
}
