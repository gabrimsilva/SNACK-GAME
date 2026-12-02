/**
 * Modo transmissão: escala do palco alinhada a pixels físicos, janela 9:16 e
 * parâmetros de URL. (A renderização em si é validada no navegador.)
 */
import { describe, expect, it } from 'vitest';
import { fitScale, STAGE_H, STAGE_W } from '../src/ui/Stage';
import { streamParams, streamUrl, streamWindowSize } from '../src/ui/streamWindow';

describe('escala do palco', () => {
  it('janela 9:16 exata: escala 1 em 1080×1920 e 0,5 em 540×960', () => {
    expect(fitScale(1080, 1920, 1)).toBe(1);
    expect(fitScale(540, 960, 1)).toBe(0.5);
    expect(fitScale(540, 960, 2)).toBe(0.5); // 540 CSS × 2 = 1080 físicos
  });

  it('largura do palco sempre num número inteiro de pixels físicos', () => {
    for (const [w, h, dpr] of [
      [608, 1080, 1],
      [495, 880, 1.25],
      [777, 1301, 1.5],
      [1920, 1080, 1],
      [412, 915, 2.625],
    ]) {
      const s = fitScale(w, h, dpr);
      const devW = STAGE_W * s * dpr;
      expect(Math.abs(devW - Math.round(devW))).toBeLessThan(1e-6);
      expect(STAGE_W * s).toBeLessThanOrEqual(w + 1e-9);
      expect(STAGE_H * s).toBeLessThanOrEqual(h + 1e-9);
    }
  });
});

describe('janela de transmissão', () => {
  it('9:16, a maior que cabe na área útil da tela', () => {
    const a = streamWindowSize(1536, 912);
    expect(a.height).toBeLessThanOrEqual(912);
    expect(Math.abs(a.width / a.height - 9 / 16)).toBeLessThan(0.01);
    // tela estreita (monitor em pé): limitada pela largura
    const b = streamWindowSize(400, 1900);
    expect(b.width).toBe(400);
    expect(Math.abs(b.width / b.height - 9 / 16)).toBeLessThan(0.01);
  });

  it('endereço e parâmetros: ?live=1, ?modo=tiktok|sim, ?fps=1', () => {
    expect(streamUrl('TIKTOK_LIVE', 'http://localhost:5173')).toBe('http://localhost:5173/?live=1&modo=tiktok');
    expect(streamUrl('SIMULATION', 'http://localhost:5173')).toBe('http://localhost:5173/?live=1&modo=sim');
    expect(streamParams('?live=1&modo=tiktok')).toEqual({ live: true, mode: 'TIKTOK_LIVE', fps: false, guides: false, gifts: false });
    expect(streamParams('?fps=1')).toEqual({ live: false, mode: null, fps: true, guides: false, gifts: false });
    expect(streamParams('?live=1&guias=1')).toMatchObject({ live: true, guides: true });
    expect(streamParams('?live=1&presentes=1')).toMatchObject({ gifts: true });
    expect(streamParams('?modo=qualquer')).toMatchObject({ mode: null });
  });
});
