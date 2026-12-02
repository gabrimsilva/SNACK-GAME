import type { LiveMode } from '../integration/liveProtocol';

export interface StreamParams {
  /** `?live=1`: abre direto no modo transmissão. */
  live: boolean;
  /** `?modo=tiktok`: começa no modo TIKTOK LIVE (eventos reais). */
  mode: LiveMode | null;
  /** `?fps=1`: mostra FPS e a resolução real do canvas (diagnóstico). */
  fps: boolean;
  /** `?guias=1`: mostra a área do avatar e as zonas da interface do TikTok (enquadramento no OBS). */
  guides: boolean;
  /** `?presentes=1`: mostra a linha de presentes acima do tabuleiro (só exibição). */
  gifts: boolean;
}

export function streamParams(search = typeof window !== 'undefined' ? window.location.search : ''): StreamParams {
  const q = new URLSearchParams(search);
  const modo = q.get('modo');
  return {
    live: q.get('live') === '1',
    mode: modo === 'tiktok' ? 'TIKTOK_LIVE' : modo === 'sim' ? 'SIMULATION' : null,
    fps: q.get('fps') === '1',
    guides: q.get('guias') === '1',
    gifts: q.get('presentes') === '1',
  };
}

/** Proporção do palco. */
const RATIO = 9 / 16;
/** Folga para a barra de título do pop-up (pixels CSS). */
const POPUP_CHROME_PX = 70;

/** Endereço da janela de transmissão para o modo atual. */
export function streamUrl(mode: LiveMode, origin = window.location.origin): string {
  return `${origin}/?live=1&modo=${mode === 'TIKTOK_LIVE' ? 'tiktok' : 'sim'}`;
}

/**
 * Tamanho da janela 9:16: a maior que cabe na área útil da tela. A altura
 * física da tela é o limite real da captura de janela.
 */
export function streamWindowSize(availW: number, availH: number): { width: number; height: number } {
  let height = Math.max(320, availH - POPUP_CHROME_PX);
  let width = Math.round(height * RATIO);
  if (width > availW) {
    width = availW;
    height = Math.round(width / RATIO);
  }
  return { width, height };
}

/**
 * Abre o jogo numa janela exclusiva (pop-up sem abas nem botões de
 * navegação), 9:16, no canto superior esquerdo da tela. Retorna `null` se o
 * navegador bloquear. Para uma janela sem barra de endereço use `npm run janela`.
 */
export function openStreamWindow(mode: LiveMode): Window | null {
  const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
  const { width, height } = streamWindowSize(scr.availWidth, scr.availHeight);
  const features = `popup=yes,width=${width},height=${height},left=${scr.availLeft ?? 0},top=${scr.availTop ?? 0}`;
  return window.open(streamUrl(mode), 'snake-live-transmissao', features);
}
