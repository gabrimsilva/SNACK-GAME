/**
 * Efeitos visuais do tabuleiro (puros, dirigidos por tempo, testáveis):
 * cor metálica, tremor, flash, partículas de explosão, recompensa dourada e
 * confete de vitória. Nunca afetam a lógica nem o ritmo do jogo.
 */
export interface EffectsOptions {
  /** Liga/desliga todos os efeitos de impacto. */
  enabled: boolean;
  /** Multiplicador geral de intensidade (0..1+). */
  intensity: number;
  /** Cor metálica: tempo cinza antes de voltar ao dourado. */
  tintHoldMs: number;
  /** Retorno suave ao dourado. */
  tintFadeMs: number;
  shakeEnabled: boolean;
  /** Amplitude inicial do tremor (px, entre 3 e 6 recomendado). */
  shakePx: number;
  shakeMs: number;
  flashEnabled: boolean;
  /** Opacidade máxima do flash (semitransparente). */
  flashAlpha: number;
  flashMs: number;
  /** Intervalo mínimo entre flashes (fotossensibilidade: < 3 por segundo). */
  flashMinIntervalMs: number;
  particleCount: number;
  particleLifeMs: number;
  confettiCount: number;
  confettiMs: number;
}

export const DEFAULT_EFFECTS: EffectsOptions = {
  enabled: true,
  intensity: 1,
  tintHoldMs: 600,
  tintFadeMs: 350,
  shakeEnabled: true,
  shakePx: 5,
  shakeMs: 200,
  flashEnabled: true,
  flashAlpha: 0.22,
  flashMs: 100,
  flashMinIntervalMs: 400,
  particleCount: 16,
  particleLifeMs: 550,
  confettiCount: 140,
  confettiMs: 2600,
};

export interface Particle {
  /** Posição em células. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  start: number;
  life: number;
  size: number;
  color: string;
  gravity: number;
  spin?: number;
}

const EXPLOSION_COLORS = ['#9ca3af', '#d1d5db', '#ffffff', '#fb923c', '#f97316', '#6b7280'];
const GOLD_COLORS = ['#fde68a', '#fcd34d', '#f59e0b', '#fff7d6'];
const CONFETTI_COLORS = ['#e3ad2f', '#fde68a', '#ef4444', '#ffffff', '#22c55e', '#3b82f6'];
const MAX_PARTICLES = 400;

export class EffectsController {
  readonly particles: Particle[] = [];
  private tintStart = -Infinity;
  private shakeStart = -Infinity;
  private shakeAmp = 0;
  private flashStart = -Infinity;
  private lastFlash = -Infinity;
  private confettiUntil = -Infinity;
  /** Contadores (diagnóstico e testes). */
  readonly counters = { explosions: 0, flashes: 0, flashesSkipped: 0 };

  constructor(
    public opts: EffectsOptions = { ...DEFAULT_EFFECTS },
    private readonly random: () => number = Math.random,
  ) {}

  /** Todos os efeitos da bomba, disparados juntos (sincronizados). */
  bombExplosion(cellX: number, cellY: number, now: number): void {
    this.counters.explosions++;
    this.tintStart = now; // cinza imediato; reinicia, não acumula
    if (!this.opts.enabled) return;
    const k = Math.max(0, this.opts.intensity);
    if (this.opts.shakeEnabled) {
      // Sem acúmulo: nova explosão reinicia o tremor na amplitude base.
      this.shakeStart = now;
      this.shakeAmp = Math.min(6, Math.max(0, this.opts.shakePx * k));
    }
    if (this.opts.flashEnabled) {
      if (now - this.lastFlash >= this.opts.flashMinIntervalMs) {
        this.flashStart = now;
        this.lastFlash = now;
        this.counters.flashes++;
      } else {
        this.counters.flashesSkipped++;
      }
    }
    this.burst(cellX, cellY, now, Math.round(this.opts.particleCount * k), EXPLOSION_COLORS, 4.5, 0.6);
  }

  /** Pequena animação dourada de recompensa (maçã dourada). */
  goldenReward(cellX: number, cellY: number, now: number): void {
    if (!this.opts.enabled) return;
    this.burst(cellX, cellY, now, Math.round(18 * this.opts.intensity), GOLD_COLORS, 3, -0.8);
  }

  /** Faíscas discretas do item gerador de bombas. */
  specialBurst(cellX: number, cellY: number, now: number): void {
    if (!this.opts.enabled) return;
    this.burst(cellX, cellY, now, Math.round(12 * this.opts.intensity), EXPLOSION_COLORS, 3, 0.3);
  }

  /** Confete de vitória (dura `confettiMs`). */
  celebrate(now: number, boardCells: number): void {
    this.confettiUntil = now + this.opts.confettiMs;
    if (!this.opts.enabled) return;
    for (let i = 0; i < this.opts.confettiCount; i++) {
      this.push({
        x: this.random() * boardCells,
        y: -1 - this.random() * boardCells * 0.6,
        vx: (this.random() - 0.5) * 1.5,
        vy: 3 + this.random() * 4,
        start: now + this.random() * 600,
        life: this.opts.confettiMs,
        size: 0.18 + this.random() * 0.14,
        color: CONFETTI_COLORS[Math.floor(this.random() * CONFETTI_COLORS.length)],
        gravity: 1.2,
        spin: this.random() * 6,
      });
    }
  }

  get celebrating(): boolean {
    return this.confettiUntil > -Infinity;
  }

  private burst(cx: number, cy: number, now: number, count: number, colors: string[], speed: number, gravity: number): void {
    for (let i = 0; i < count; i++) {
      const a = this.random() * Math.PI * 2;
      const v = speed * (0.4 + this.random() * 0.8);
      this.push({
        x: cx + 0.5,
        y: cy + 0.5,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        start: now,
        life: this.opts.particleLifeMs * (0.7 + this.random() * 0.5),
        size: 0.06 + this.random() * 0.08,
        color: colors[Math.floor(this.random() * colors.length)],
        gravity,
      });
    }
  }

  private push(p: Particle): void {
    this.particles.push(p);
    if (this.particles.length > MAX_PARTICLES) this.particles.splice(0, this.particles.length - MAX_PARTICLES);
  }

  /** 0..1 — quanto a cobra está "metálica" agora. */
  tint(now: number): number {
    const t = now - this.tintStart;
    if (t < 0) return 0;
    if (t <= this.opts.tintHoldMs) return 1;
    const f = (t - this.opts.tintHoldMs) / Math.max(1, this.opts.tintFadeMs);
    return f >= 1 ? 0 : 1 - f * f * (3 - 2 * f); // suave (smoothstep)
  }

  /** Deslocamento do tremor (px) — decai até zero. */
  shake(now: number): { x: number; y: number } {
    const t = now - this.shakeStart;
    if (!this.opts.enabled || !this.opts.shakeEnabled || t < 0 || t >= this.opts.shakeMs) return { x: 0, y: 0 };
    const decay = Math.pow(1 - t / this.opts.shakeMs, 2);
    const a = this.shakeAmp * decay;
    return { x: Math.sin(t * 0.21) * a, y: Math.cos(t * 0.29 + 1.3) * a * 0.8 };
  }

  /** Opacidade do flash branco (0 quando inativo). */
  flash(now: number): number {
    const t = now - this.flashStart;
    if (!this.opts.enabled || !this.opts.flashEnabled || t < 0 || t >= this.opts.flashMs) return 0;
    return this.opts.flashAlpha * (1 - t / this.opts.flashMs) * Math.min(1, this.opts.intensity);
  }

  /** Remove partículas expiradas. */
  prune(now: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (now - p.start > p.life) this.particles.splice(i, 1);
    }
    if (now > this.confettiUntil) this.confettiUntil = -Infinity;
  }

  /** Desenha as partículas (coordenadas em células → px com `cs`). */
  drawParticles(ctx: CanvasRenderingContext2D, now: number, cs: number): void {
    this.prune(now);
    for (const p of this.particles) {
      const t = (now - p.start) / 1000;
      if (t < 0) continue;
      const life = p.life / 1000;
      const x = (p.x + p.vx * t) * cs;
      const y = (p.y + p.vy * t + 0.5 * p.gravity * t * t) * cs;
      const alpha = Math.max(0, 1 - t / life);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.spin !== undefined) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.spin * t);
        ctx.fillRect(-p.size * cs * 0.5, -p.size * cs * 0.25, p.size * cs, p.size * cs * 0.5);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(x, y, p.size * cs * (0.6 + 0.4 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}
