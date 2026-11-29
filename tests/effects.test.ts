import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { DEFAULT_EFFECTS, EffectsController } from '../src/render/effects';

const fx = (over = {}) => {
  const rng = new Rng(1);
  return new EffectsController({ ...DEFAULT_EFFECTS, ...over }, () => rng.next());
};

describe('explosão da bomba — efeitos sincronizados', () => {
  it('cinza metálico imediato por ~600 ms e retorno suave ao dourado', () => {
    const e = fx();
    e.bombExplosion(5, 5, 1000);
    expect(e.tint(1000)).toBe(1); // instantâneo
    expect(e.tint(1599)).toBe(1); // permanece cinza
    const mid = e.tint(1600 + DEFAULT_EFFECTS.tintFadeMs / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1); // retorno gradual
    expect(e.tint(1600 + DEFAULT_EFFECTS.tintFadeMs + 1)).toBe(0);
  });

  it('tremor: 3–6 px, ~200 ms, decai até estabilizar', () => {
    const e = fx();
    e.bombExplosion(5, 5, 0);
    let max = 0;
    let late = 0;
    for (let t = 0; t < 200; t += 2) {
      const s = e.shake(t);
      const amp = Math.hypot(s.x, s.y);
      if (t < 40) max = Math.max(max, amp);
      if (t > 160) late = Math.max(late, amp);
    }
    expect(max).toBeGreaterThanOrEqual(3);
    expect(max).toBeLessThanOrEqual(6 * Math.SQRT2);
    expect(late).toBeLessThan(max * 0.25); // redução progressiva
    expect(e.shake(200)).toEqual({ x: 0, y: 0 });
  });

  it('explosões consecutivas não acumulam tremor nem flashes', () => {
    const e = fx();
    for (let i = 0; i < 10; i++) e.bombExplosion(5, 5, i * 20); // 10 bombas em 200 ms
    let max = 0;
    for (let t = 180; t < 400; t += 2) {
      const s = e.shake(t);
      max = Math.max(max, Math.abs(s.x), Math.abs(s.y));
    }
    expect(max).toBeLessThanOrEqual(DEFAULT_EFFECTS.shakePx + 1e-9);
    expect(e.counters.flashes).toBe(1); // limitação de frequência (fotossensibilidade)
    expect(e.counters.flashesSkipped).toBe(9);
  });

  it('flash branco semitransparente de ~100 ms, no máximo 1 a cada 400 ms', () => {
    const e = fx();
    e.bombExplosion(1, 1, 0);
    expect(e.flash(0)).toBeCloseTo(DEFAULT_EFFECTS.flashAlpha);
    expect(e.flash(0)).toBeLessThanOrEqual(0.3);
    expect(e.flash(50)).toBeLessThan(e.flash(0));
    expect(e.flash(DEFAULT_EFFECTS.flashMs)).toBe(0);
    e.bombExplosion(1, 1, 300);
    expect(e.flash(300)).toBe(0); // bloqueado
    e.bombExplosion(1, 1, 450);
    expect(e.flash(450)).toBeGreaterThan(0);
    // Nunca mais de ~2,5 flashes por segundo
    const f = fx();
    for (let t = 0; t < 10_000; t += 50) f.bombExplosion(1, 1, t);
    expect(f.counters.flashes).toBeLessThanOrEqual(26);
  });

  it('partículas discretas em cinza, branco e laranja', () => {
    const e = fx();
    e.bombExplosion(3, 4, 0);
    expect(e.particles.length).toBe(DEFAULT_EFFECTS.particleCount);
    const palette = new Set(['#9ca3af', '#d1d5db', '#ffffff', '#fb923c', '#f97316', '#6b7280']);
    for (const p of e.particles) {
      expect(palette.has(p.color)).toBe(true);
      expect(p.size).toBeLessThan(0.2);
    }
    e.prune(DEFAULT_EFFECTS.particleLifeMs * 2);
    expect(e.particles).toHaveLength(0);
  });

  it('flashes e tremores podem ser desativados; intensidade configurável', () => {
    const e = fx({ flashEnabled: false, shakeEnabled: false });
    e.bombExplosion(1, 1, 0);
    expect(e.flash(10)).toBe(0);
    expect(e.shake(10)).toEqual({ x: 0, y: 0 });
    expect(e.tint(10)).toBe(1); // a mudança de cor continua
    const off = fx({ enabled: false });
    off.bombExplosion(1, 1, 0);
    expect(off.particles).toHaveLength(0);
    const half = fx({ intensity: 0.5 });
    half.bombExplosion(1, 1, 0);
    expect(half.particles.length).toBe(Math.round(DEFAULT_EFFECTS.particleCount * 0.5));
  });

  it('recompensa dourada e confete de vitória', () => {
    const e = fx();
    e.goldenReward(2, 2, 0);
    expect(e.particles.length).toBeGreaterThan(0);
    e.celebrate(0, 20);
    expect(e.celebrating).toBe(true);
    expect(e.particles.length).toBeGreaterThan(DEFAULT_EFFECTS.confettiCount);
  });
});
