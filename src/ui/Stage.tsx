import { useEffect, useState, type ReactNode } from 'react';

export const STAGE_W = 1080;
export const STAGE_H = 1920;

/**
 * Palco fixo de 1080x1920 (vertical, pronto para transmissão),
 * escalado para caber na janela sem distorcer.
 */
export function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  return (
    <div className="fixed inset-0 flex items-center justify-center overflow-hidden bg-[#05070c]">
      <div style={{ width: STAGE_W * scale, height: STAGE_H * scale }} className="relative">
        <div
          className="stage-bg absolute left-0 top-0 origin-top-left overflow-hidden"
          style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${scale})` }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
