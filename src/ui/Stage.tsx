import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export const STAGE_W = 1080;
export const STAGE_H = 1920;

export interface StageMetrics {
  /** Pixels CSS da janela por pixel do palco (1080 de largura = escala 1). */
  scale: number;
  /** Pixels físicos por pixel CSS (zoom do sistema/navegador). */
  dpr: number;
}

const StageContext = createContext<StageMetrics>({ scale: 1, dpr: 1 });

/** Escala e devicePixelRatio atuais — para o canvas renderizar 1:1 com a tela. */
export const useStageMetrics = () => useContext(StageContext);

/**
 * `zoom` refaz o layout no tamanho final: textos, bordas e ícones são
 * rasterizados direto na resolução da tela, alinhados à grade de pixels.
 * `transform: scale()` (usado só como alternativa) pode deixar contornos em
 * posições fracionárias e suavizá-los.
 */
const ZOOM_OK = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('zoom', '0.5');

function readDpr(): number {
  return typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

/** Escala que cabe na janela, arredondada para que a largura do palco caia num número inteiro de pixels físicos. */
export function fitScale(winW: number, winH: number, dpr: number): number {
  const raw = Math.min(winW / STAGE_W, winH / STAGE_H);
  const devW = Math.max(1, Math.floor(STAGE_W * raw * dpr));
  return devW / (STAGE_W * dpr);
}

/**
 * Palco fixo de 1080x1920 (9:16), escalado para caber na janela sem
 * distorcer. Na janela de transmissão (9:16) ocupa a área inteira.
 */
export function Stage({ children }: { children: ReactNode }) {
  const [metrics, setMetrics] = useState<StageMetrics>(() => ({
    scale: fitScale(window.innerWidth, window.innerHeight, readDpr()),
    dpr: readDpr(),
  }));

  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const fit = () => {
      const dpr = readDpr();
      setMetrics({ scale: fitScale(window.innerWidth, window.innerHeight, dpr), dpr });
      // Mudança de devicePixelRatio (outro monitor, zoom do navegador).
      mq?.removeEventListener('change', fit);
      mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
      mq.addEventListener('change', fit);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      mq?.removeEventListener('change', fit);
    };
  }, []);

  const { scale, dpr } = metrics;
  // Centraliza em pixels físicos inteiros: sem meio pixel de deslocamento
  // (que obrigaria o navegador a reamostrar canvas e textos).
  const vw = typeof window !== 'undefined' ? window.innerWidth : STAGE_W;
  const vh = typeof window !== 'undefined' ? window.innerHeight : STAGE_H;
  const left = Math.max(0, Math.floor((vw * dpr - STAGE_W * scale * dpr) / 2)) / dpr;
  const top = Math.max(0, Math.floor((vh * dpr - STAGE_H * scale * dpr) / 2)) / dpr;
  return (
    <StageContext.Provider value={metrics}>
      <div className="stage-bg fixed inset-0 overflow-hidden">
        <div className="absolute" style={{ left, top, width: STAGE_W * scale, height: STAGE_H * scale }}>
          {ZOOM_OK ? (
            <div data-stage className="relative overflow-hidden" style={{ width: STAGE_W, height: STAGE_H, zoom: scale }}>
              {children}
            </div>
          ) : (
            <div
              data-stage
              className="absolute left-0 top-0 origin-top-left overflow-hidden"
              style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${scale})` }}
            >
              {children}
            </div>
          )}
        </div>
      </div>
    </StageContext.Provider>
  );
}
