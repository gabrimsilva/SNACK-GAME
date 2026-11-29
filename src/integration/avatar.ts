/**
 * Avatar local (SVG em data URI) com as iniciais do nome — usado como foto
 * de perfil quando não há URL real (ex.: eventos simulados). Sem serviços externos.
 */
const PALETTE = ['#e3ad2f', '#ef4444', '#22c55e', '#3b82f6', '#a855f7', '#f97316', '#14b8a6', '#ec4899'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function initials(name: string): string {
  const clean = name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
  const parts = clean.split(/[ ._-]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function avatarDataUrl(name: string): string {
  const h = hash(name);
  const bg = PALETTE[h % PALETTE.length];
  const bg2 = PALETTE[(h >>> 8) % PALETTE.length];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/>` +
    `<stop offset="1" stop-color="${bg2}"/></linearGradient></defs>` +
    `<circle cx="48" cy="48" r="48" fill="url(#g)"/>` +
    `<text x="48" y="60" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="800" ` +
    `text-anchor="middle" fill="#0b0f17">${initials(name)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
