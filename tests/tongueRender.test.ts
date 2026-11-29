/**
 * Verifica que a língua bifurcada é REALMENTE desenhada pelo renderizador:
 * canvas falso que registra cada traço (cor, largura, coordenadas).
 */
import { describe, expect, it } from 'vitest';
import { CanvasRenderer } from '../src/render/CanvasRenderer';
import { theme } from '../src/render/theme';
import { makeEngine, setScene } from './helpers';

interface Stroke {
  color: string;
  width: number;
  points: Array<[number, number]>;
}

function fakeCanvas() {
  const strokes: Stroke[] = [];
  let path: Array<[number, number]> = [];
  const state: Record<string, unknown> = { strokeStyle: '#000', lineWidth: 1 };
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      switch (prop) {
        case 'beginPath':
          return () => (path = []);
        case 'moveTo':
        case 'lineTo':
          return (x: number, y: number) => path.push([x, y]);
        case 'stroke':
          return () =>
            strokes.push({ color: String(target.strokeStyle), width: Number(target.lineWidth), points: [...path] });
        case 'createRadialGradient':
        case 'createLinearGradient':
          return () => gradient;
        default:
          return () => undefined; // demais métodos do canvas: sem efeito
      }
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, strokes };
}

describe('língua bifurcada (renderização)', () => {
  it('aparece ocasionalmente, vermelha, bifurcada, à frente da cabeça e na direção do movimento', () => {
    const e = makeEngine();
    setScene(e, { snake: [[6, 5], [5, 5], [4, 5]], apples: [[15, 15]] });
    const { canvas, strokes } = fakeCanvas();
    const r = new CanvasRenderer(canvas);
    r.resize(400); // célula = 20 px
    const cs = 20;
    const head = { x: 6.5 * cs, y: 5.5 * cs };
    let framesWithTongue = 0;
    let frames = 0;
    let maxReach = 0;
    let forks = 0;
    for (let t = 0; t < 30_000; t += 16) {
      const before = strokes.length;
      r.render(e.getState(), 1, t, { showPath: false });
      frames++;
      const tongue = strokes.slice(before).filter((s) => s.color === theme.tongue);
      if (tongue.length > 0) {
        framesWithTongue++;
        for (const s of tongue) {
          // 1 segmento central + 2 pontas = 6 pontos (moveTo/lineTo)
          if (s.points.length >= 6) forks++;
          for (const [x, y] of s.points) {
            expect(x).toBeGreaterThanOrEqual(head.x - 0.01); // aponta para a direita (direção do movimento)
            expect(Math.abs(y - head.y)).toBeLessThan(cs * 0.5);
            maxReach = Math.max(maxReach, Math.hypot(x - head.x, y - head.y));
          }
          expect(s.width).toBeLessThan(cs * 0.1); // fina
        }
      }
    }
    const visible = framesWithTongue / frames;
    expect(visible).toBeGreaterThan(0.03); // perceptível…
    expect(visible).toBeLessThan(0.2); // …mas escondida na maior parte do tempo
    expect(forks).toBeGreaterThan(0); // ponta bifurcada desenhada
    // ultrapassa o contorno da cabeça (raio ≈ 0,5 célula) de forma visível
    expect(maxReach).toBeGreaterThan(cs * 0.7);
    expect(maxReach).toBeLessThan(cs * 1.1); // pequena, sem exagero
  });

  it('não aparece com a cobra morta', () => {
    const e = makeEngine();
    e.step('up'); // bate na parede
    const { canvas, strokes } = fakeCanvas();
    const r = new CanvasRenderer(canvas);
    r.resize(400);
    for (let t = 0; t < 20_000; t += 16) r.render(e.getState(), 1, t, { showPath: false });
    expect(strokes.some((s) => s.color === theme.tongue)).toBe(false);
  });
});
