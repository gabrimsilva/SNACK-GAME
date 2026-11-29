import type { SpecialKind } from '../engine/types';

/**
 * Ícones dos itens especiais — registro substituível: trocar o desenho de um
 * evento (ex.: pelo ícone oficial de um presente) não exige mexer na lógica.
 */
export type SpecialIconDrawer = (ctx: CanvasRenderingContext2D, x: number, y: number, cs: number, t: number) => void;

/** Maçã dourada: formato da maçã normal, dourada, brilho discreto e pulsação sutil. */
const goldenApple: SpecialIconDrawer = (ctx, x, y, cs, t) => {
  const pulse = 1 + Math.sin(t / 260) * 0.05;
  const r = cs * 0.34 * pulse;
  ctx.save();
  ctx.shadowColor = 'rgba(255, 205, 80, 0.55)';
  ctx.shadowBlur = cs * (0.25 + 0.1 * Math.sin(t / 300));
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#fff1a8');
  g.addColorStop(0.55, '#f2c33c');
  g.addColorStop(1, '#b8860b');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y + r * 0.05, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#6b3e1e';
  ctx.lineWidth = Math.max(1, cs * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.75);
  ctx.lineTo(x + r * 0.1, y - r * 1.15);
  ctx.stroke();
  ctx.fillStyle = '#4ade80';
  ctx.beginPath();
  ctx.ellipse(x + r * 0.38, y - r * 1.0, r * 0.3, r * 0.14, -0.5, 0, Math.PI * 2);
  ctx.fill();
  // brilho em estrela, girando devagar
  const a = t / 900;
  const sx = x - r * 0.45;
  const sy = y - r * 0.35;
  const s = cs * 0.09 * (0.7 + 0.3 * Math.sin(t / 200));
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(1, cs * 0.025);
  ctx.beginPath();
  for (let k = 0; k < 2; k++) {
    const ang = a + (k * Math.PI) / 2;
    ctx.moveTo(sx - Math.cos(ang) * s, sy - Math.sin(ang) * s);
    ctx.lineTo(sx + Math.cos(ang) * s, sy + Math.sin(ang) * s);
  }
  ctx.stroke();
};

/** Item gerador de bombas: bomba com faixa de alerta listrada e anel tracejado. */
const specialBomb: SpecialIconDrawer = (ctx, x, y, cs, t) => {
  const r = cs * 0.34;
  ctx.save();
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.7)';
  ctx.lineWidth = Math.max(1, cs * 0.04);
  ctx.setLineDash([cs * 0.08, cs * 0.08]);
  ctx.lineDashOffset = t / 40;
  ctx.beginPath();
  ctx.arc(x, y, cs * 0.47, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r);
  g.addColorStop(0, '#5b6472');
  g.addColorStop(1, '#151a24');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y + r * 0.08, r, 0, Math.PI * 2);
  ctx.fill();
  // faixa de alerta (amarelo/preto) recortada no corpo
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y + r * 0.08, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#facc15';
  ctx.fillRect(x - r, y - r * 0.12, r * 2, r * 0.42);
  ctx.fillStyle = '#111827';
  for (let k = -3; k <= 3; k++) {
    ctx.beginPath();
    const bx = x + k * r * 0.35;
    ctx.moveTo(bx, y - r * 0.12);
    ctx.lineTo(bx + r * 0.16, y - r * 0.12);
    ctx.lineTo(bx + r * 0.02, y + r * 0.3);
    ctx.lineTo(bx - r * 0.14, y + r * 0.3);
    ctx.fill();
  }
  ctx.restore();
  // pavio + faísca contida
  ctx.strokeStyle = '#d6b98c';
  ctx.lineWidth = Math.max(1, cs * 0.06);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + r * 0.45, y - r * 0.65);
  ctx.quadraticCurveTo(x + r * 0.9, y - r * 1.2, x + r * 0.6, y - r * 1.35);
  ctx.stroke();
  ctx.fillStyle = '#fb923c';
  ctx.beginPath();
  ctx.arc(x + r * 0.6, y - r * 1.35, cs * 0.06 * (0.8 + 0.2 * Math.sin(t / 70)), 0, Math.PI * 2);
  ctx.fill();
};

export const SPECIAL_ICONS: Record<SpecialKind, SpecialIconDrawer> = {
  GOLDEN_APPLE: goldenApple,
  SPECIAL_BOMB: specialBomb,
};
