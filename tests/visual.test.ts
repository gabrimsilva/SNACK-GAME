import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { FloatingScores, floatingFrame } from '../src/render/FloatingScores';
import { DEFAULT_TONGUE, TongueAnimator, tongueExtension } from '../src/render/tongue';

describe('pontuação flutuante', () => {
  it('sobe, cresce levemente no início e some gradualmente em ~800 ms', () => {
    const start = floatingFrame(0, 800, 1.3);
    const pop = floatingFrame(120, 800, 1.3);
    const mid = floatingFrame(400, 800, 1.3);
    const late = floatingFrame(760, 800, 1.3);
    expect(start.alpha).toBe(1);
    expect(pop.scale).toBeGreaterThan(1.1); // leve aumento inicial
    expect(mid.scale).toBe(1);
    expect(mid.dy).toBeLessThan(0); // movimento ascendente
    expect(late.dy).toBeLessThan(mid.dy);
    expect(late.alpha).toBeLessThan(0.2); // desaparecimento gradual
    expect(floatingFrame(800, 800, 1.3).done).toBe(true);
  });

  it('suporta várias animações simultâneas e remove as concluídas', () => {
    const f = new FloatingScores({ durationMs: 800, riseCells: 1.3 });
    f.add(5, 5, 125, 0);
    f.add(5, 5, 125, 50);
    f.add(6, 5, -125, 100);
    expect(f.items).toHaveLength(3);
    expect(new Set(f.items.map((i) => i.jitter)).size).toBeGreaterThan(1); // não se sobrepõem
    f.prune(820); // só a primeira (início 0) terminou
    expect(f.items).toHaveLength(2);
    f.prune(2000);
    expect(f.items).toHaveLength(0);
  });

  it('duração configurável', () => {
    expect(floatingFrame(500, 400, 1).done).toBe(true);
    expect(floatingFrame(500, 1200, 1).done).toBe(false);
  });
});

describe('língua bifurcada', () => {
  it('extensão rápida com dois flicks e retração completa', () => {
    expect(tongueExtension(0)).toBe(0);
    expect(tongueExtension(0.25)).toBeCloseTo(1);
    expect(tongueExtension(0.5)).toBeCloseTo(0, 5);
    expect(tongueExtension(0.75)).toBeCloseTo(0.75);
    expect(tongueExtension(1)).toBe(0);
  });

  it('fica escondida na maior parte do tempo e aparece em intervalos aleatórios', () => {
    const rng = new Rng(5);
    const t = new TongueAnimator(DEFAULT_TONGUE, () => rng.next());
    let visible = 0;
    let flicks = 0;
    let was = false;
    const total = 60_000;
    for (let now = 0; now < total; now += 10) {
      const ext = t.extension(now);
      const on = ext > 0.02;
      if (on) visible += 10;
      if (on && !was) flicks++;
      was = on;
    }
    expect(visible / total).toBeLessThan(0.2); // escondida na maior parte do tempo
    expect(visible / total).toBeGreaterThan(0.04); // mas perceptível
    expect(flicks).toBeGreaterThan(10); // intervalos curtos e aleatórios
    expect(flicks).toBeLessThan(45);
  });
});
