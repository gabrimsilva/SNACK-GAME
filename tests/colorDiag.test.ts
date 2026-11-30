/**
 * Ferramenta de diagnóstico de cor (src/diag): o analisador precisa apontar
 * a conversão certa quando a captura sofre um erro conhecido, e separar
 * isso de processamento de imagem (filtro/realce).
 */
import { describe, expect, it } from 'vitest';
import {
  HYPOTHESES,
  PATCHES,
  SHARP_ZONES,
  hexToRgb,
  modulation,
  summarize,
  yuvRoundTrip,
  type Pair,
  type RGB,
} from '../src/diag/colorDiag';
import { theme } from '../src/render/theme';

const captured = (f: (c: RGB) => RGB): Pair[] =>
  PATCHES.map((p) => ({ id: p.id, kind: p.kind, expected: hexToRgb(p.hex), observed: f(hexToRgb(p.hex)) }));

describe('padrão de teste', () => {
  it('usa as cores reais da paleta do jogo', () => {
    const hexes = new Set(PATCHES.map((p) => p.hex.toLowerCase()));
    for (const k of ['boardBg', 'snakeHead', 'snakeTail', 'snakeOutline', 'appleLight', 'appleDark', 'appleLeaf'] as const)
      expect(hexes.has(theme[k].toLowerCase())).toBe(true);
  });

  it('amostras e zonas cabem em 1080×1920 sem sobreposição', () => {
    const rects = [...PATCHES, ...SHARP_ZONES];
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1080);
      expect(r.y + r.h).toBeLessThanOrEqual(1920);
    }
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${(a as { id: string }).id} × ${(b as { id: string }).id}`).toBe(false);
      }
  });
});

describe('análise de cor', () => {
  it('sem conversão errada: veredito "ok"', () => {
    const s = summarize(captured((c) => c));
    expect(s.verdict).toBe('ok');
    expect(s.directErr).toBeLessThan(0.01);
  });

  it.each(HYPOTHESES.filter((h) => !(h.enc.m === h.dec.m && h.enc.full === h.dec.full && !h.swapUV)).map((h) => [h.id, h]))(
    'identifica a conversão %s',
    (_id, h) => {
      const s = summarize(captured((c) => yuvRoundTrip(c, h)));
      // A melhor hipótese reproduz a captura (pode haver empate exato com uma equivalente).
      expect(s.ranked[0].err).toBeLessThan(1);
      const tied = s.ranked.filter((r) => r.err <= s.ranked[0].err + 1e-9).map((r) => r.h.id);
      expect(tied).toContain(h.id);
      expect(s.verdict).toBe('conversao');
    },
  );

  it('limitado lido como completo: preto sobe para ~16 e branco cai para ~235', () => {
    const h = HYPOTHESES.find((x) => x.id === '709L-709F')!;
    const s = summarize(captured((c) => yuvRoundTrip(c, h)));
    expect(s.black).toBeGreaterThan(14);
    expect(s.white).toBeLessThan(237);
  });

  it('filtro de realce (dessatura, clareia e puxa para o verde) é classificado como processamento', () => {
    const filtro = ([r, g, b]: RGB): RGB => {
      const y = 0.3 * r + 0.59 * g + 0.11 * b;
      const mix = (v: number) => y + (v - y) * 0.6; // −40% saturação
      return [mix(r) * 0.9 + 30, mix(g) * 0.9 + 40, mix(b) * 0.9 + 22].map((v) => Math.round(Math.min(255, v))) as RGB;
    };
    const s = summarize(captured(filtro));
    expect(s.verdict).toBe('processamento');
    expect(s.saturation).toBeLessThan(0.75);
    expect(s.bias[1]).toBeGreaterThan(s.bias[0]);
  });
});

describe('nitidez', () => {
  it('listras perfeitas = 100%; borradas = baixo', () => {
    const perfeito = Array.from({ length: 100 }, (_, i) => (i % 2 ? 255 : 0));
    const borrado = Array.from({ length: 100 }, (_, i) => (i % 2 ? 140 : 115));
    expect(modulation(perfeito, 'luma')).toBe(1);
    expect(modulation(borrado, 'luma')).toBeLessThan(0.15);
    const croma = Array.from({ length: 100 }, (_, i) => (i % 2 ? 255 : -255));
    expect(modulation(croma, 'croma')).toBe(1);
  });
});
