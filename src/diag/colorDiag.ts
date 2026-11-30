/**
 * Diagnóstico de cor/nitidez da cadeia de transmissão
 * (navegador → OBS → câmera virtual → TikTok LIVE Studio).
 *
 * Ferramenta isolada: NÃO é importada pelo jogo e não altera nada nele.
 * Desenha um padrão de teste com as cores exatas da paleta do jogo e
 * compara uma captura (imagem ou câmera) com os valores esperados,
 * apontando qual conversão RGB↔YUV (matriz 601/709, intervalo
 * limitado/completo, U/V trocados) explica a diferença — ou se ela vem de
 * processamento de imagem (filtro, realce, balanço de branco).
 */

export const PATTERN_W = 1080;
export const PATTERN_H = 1920;

export type RGB = [number, number, number];

export interface Patch {
  id: string;
  label: string;
  hex: string;
  kind: 'jogo' | 'primaria' | 'cinza';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SharpZone {
  id: string;
  label: string;
  kind: 'luma' | 'croma';
  /** Direção das listras: 'v' = listras verticais (variam ao longo de x). */
  dir: 'v' | 'h';
  /** Largura de cada listra em pixels. */
  period: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Centros dos marcadores (quadrados brancos) usados para localizar o padrão numa captura. */
export const FIDUCIALS = { tl: [30, 30] as const, br: [PATTERN_W - 30, PATTERN_H - 30] as const, size: 40 };

export const BACKGROUND = '#05070c';

const GRID = { x0: 30, cw: 240, gap: 20, y0: 230, ph: 110, rowH: 150 };

const PALETTE: Array<[string, string, string, Patch['kind']]> = [
  // id, rótulo, cor, tipo — cores copiadas de src/render/theme.ts e src/index.css
  ['fundo', 'fundo tabuleiro', '#0d121c', 'jogo'],
  ['casaA', 'casa A', '#111827', 'jogo'],
  ['casaB', 'casa B', '#0f1622', 'jogo'],
  ['bombaEsc', 'bomba escura', '#0b0f17', 'jogo'],
  ['ouro', 'cobra cabeça', '#e3ad2f', 'jogo'],
  ['ouroCauda', 'cobra cauda', '#c38d24', 'jogo'],
  ['contorno', 'contorno', '#6e4a0e', 'jogo'],
  ['olho', 'olho', '#f7f1e3', 'jogo'],
  ['macaLuz', 'maçã clara', '#ff6b6b', 'jogo'],
  ['maca', 'maçã escura', '#c1121f', 'jogo'],
  ['folha', 'folha', '#4ade80', 'jogo'],
  ['faisca', 'faísca', '#ffb703', 'jogo'],
  ['bomba', 'bomba', '#4b5563', 'jogo'],
  ['lingua', 'língua', '#c8323a', 'jogo'],
  ['destaque', 'destaque', '#ffd23f', 'jogo'],
  ['morta', 'cobra morta', '#7a2b2b', 'jogo'],
  ['R', 'vermelho', '#ff0000', 'primaria'],
  ['G', 'verde', '#00ff00', 'primaria'],
  ['B', 'azul', '#0000ff', 'primaria'],
  ['W', 'branco', '#ffffff', 'cinza'],
  ['C', 'ciano', '#00ffff', 'primaria'],
  ['M', 'magenta', '#ff00ff', 'primaria'],
  ['Y', 'amarelo', '#ffff00', 'primaria'],
  ['K', 'preto', '#000000', 'cinza'],
];

export const GRAY_STEPS = [0, 4, 8, 12, 16, 20, 24, 32, 64, 96, 128, 160, 192, 224, 235, 240, 248, 255];
const RAMP = { y: 1150, h: 100, w: PATTERN_W / GRAY_STEPS.length };

const hex2 = (v: number) => v.toString(16).padStart(2, '0');

export const PATCHES: Patch[] = [
  ...PALETTE.map(([id, label, hex, kind], i) => ({
    id,
    label,
    hex,
    kind,
    x: GRID.x0 + (i % 4) * (GRID.cw + GRID.gap),
    y: GRID.y0 + Math.floor(i / 4) * GRID.rowH,
    w: GRID.cw,
    h: GRID.ph,
  })),
  ...GRAY_STEPS.map((v, i) => ({
    id: `cinza${v}`,
    label: String(v),
    hex: `#${hex2(v)}${hex2(v)}${hex2(v)}`,
    kind: 'cinza' as const,
    x: Math.round(i * RAMP.w),
    y: RAMP.y,
    w: Math.round((i + 1) * RAMP.w) - Math.round(i * RAMP.w),
    h: RAMP.h,
  })),
];

const SZ = { y0: 1310, rowH: 160, h: 110 };
const zone = (i: number, z: Omit<SharpZone, 'x' | 'y' | 'w' | 'h'>): SharpZone => ({
  ...z,
  x: GRID.x0 + (i % 4) * (GRID.cw + GRID.gap),
  y: SZ.y0 + Math.floor(i / 4) * SZ.rowH,
  w: GRID.cw,
  h: SZ.h,
});

export const SHARP_ZONES: SharpZone[] = [
  zone(0, { id: 'l1v', label: 'P/B 1 px |', kind: 'luma', dir: 'v', period: 1 }),
  zone(1, { id: 'l2v', label: 'P/B 2 px |', kind: 'luma', dir: 'v', period: 2 }),
  zone(2, { id: 'l1h', label: 'P/B 1 px ─', kind: 'luma', dir: 'h', period: 1 }),
  zone(3, { id: 'l4v', label: 'P/B 4 px |', kind: 'luma', dir: 'v', period: 4 }),
  zone(4, { id: 'c1v', label: 'verm/azul 1 px', kind: 'croma', dir: 'v', period: 1 }),
  zone(5, { id: 'c2v', label: 'verm/azul 2 px', kind: 'croma', dir: 'v', period: 2 }),
  zone(6, { id: 'c4v', label: 'verm/azul 4 px', kind: 'croma', dir: 'v', period: 4 }),
  zone(7, { id: 'c2h', label: 'verm/azul 2 px ─', kind: 'croma', dir: 'h', period: 2 }),
];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

// ---------------------------------------------------------------- YUV

export type Matrix = 601 | 709;
interface Coding {
  m: Matrix;
  full: boolean;
}
export interface Hypothesis {
  id: string;
  label: string;
  enc: Coding;
  dec: Coding;
  swapUV?: boolean;
}

const K: Record<Matrix, [number, number]> = { 601: [0.299, 0.114], 709: [0.2126, 0.0722] };
const codingName = (c: Coding) => `${c.m === 601 ? 'Rec. 601' : 'Rec. 709'} ${c.full ? 'completo' : 'limitado'}`;

export const HYPOTHESES: Hypothesis[] = (() => {
  const codings: Coding[] = [
    { m: 709, full: false },
    { m: 709, full: true },
    { m: 601, full: false },
    { m: 601, full: true },
  ];
  const out: Hypothesis[] = [];
  for (const enc of codings)
    for (const dec of codings) {
      const same = enc.m === dec.m && enc.full === dec.full;
      out.push({
        id: `${enc.m}${enc.full ? 'F' : 'L'}-${dec.m}${dec.full ? 'F' : 'L'}`,
        label: same ? `sem erro de conversão (${codingName(enc)})` : `enviado ${codingName(enc)}, lido como ${codingName(dec)}`,
        enc,
        dec,
      });
    }
  for (const c of [codings[0], codings[2]])
    out.push({
      id: `${c.m}${c.full ? 'F' : 'L'}-uv`,
      label: `U e V trocados (YUY2 × UYVY), ${codingName(c)}`,
      enc: c,
      dec: c,
      swapUV: true,
    });
  return out;
})();

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** RGB (0–255) → YUV (8 bits, com arredondamento) → RGB, como a cadeia faria. */
export function yuvRoundTrip(rgb: RGB, h: Hypothesis): RGB {
  const [r, g, b] = rgb.map((v) => v / 255);
  const [kr, kb] = K[h.enc.m];
  const y = kr * r + (1 - kr - kb) * g + kb * b;
  const cb = (b - y) / (2 * (1 - kb));
  const cr = (r - y) / (2 * (1 - kr));
  const q = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  let Y: number, U: number, V: number;
  if (h.enc.full) [Y, U, V] = [q(y * 255), q(cb * 255 + 128), q(cr * 255 + 128)];
  else [Y, U, V] = [q(16 + 219 * y), q(128 + 224 * cb), q(128 + 224 * cr)];
  if (h.swapUV) [U, V] = [V, U];

  const [dr, db] = K[h.dec.m];
  let yy: number, u: number, v: number;
  if (h.dec.full) [yy, u, v] = [Y / 255, (U - 128) / 255, (V - 128) / 255];
  else [yy, u, v] = [(Y - 16) / 219, (U - 128) / 224, (V - 128) / 224];
  const R = yy + 2 * (1 - dr) * v;
  const B = yy + 2 * (1 - db) * u;
  const G = (yy - dr * R - db * B) / (1 - dr - db);
  return [R, G, B].map((c) => Math.round(255 * clamp01(c))) as RGB;
}

// ---------------------------------------------------------------- análise

export interface Pair {
  id: string;
  kind: Patch['kind'];
  expected: RGB;
  observed: RGB;
}

const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export interface Ranked {
  h: Hypothesis;
  /** Erro médio (distância RGB, 0–441). */
  err: number;
}

export function rankHypotheses(pairs: Pair[]): Ranked[] {
  return HYPOTHESES.map((h) => ({
    h,
    err: pairs.reduce((s, p) => s + dist(yuvRoundTrip(p.expected, h), p.observed), 0) / Math.max(1, pairs.length),
  })).sort((a, b) => a.err - b.err);
}

const luma = ([r, g, b]: RGB) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const chroma = ([r, g, b]: RGB) => Math.max(r, g, b) - Math.min(r, g, b);

export interface Summary {
  ranked: Ranked[];
  /** Erro médio sem nenhuma conversão (captura = original). */
  directErr: number;
  /** Nível observado do preto (0) e do branco (255), em luma. */
  black: number;
  white: number;
  /** Croma observado ÷ croma esperado nas cores do jogo e primárias (1 = igual). */
  saturation: number;
  /** Desvio médio por canal (observado − esperado), R G B. */
  bias: RGB;
  /** Degraus escuros (0…24) distinguíveis entre si. */
  darkStepsDistinct: number;
  verdict: 'ok' | 'conversao' | 'processamento';
  verdictText: string;
}

/** Limiar de "igual" para erro médio RGB (inclui ruído de compressão leve). */
export const OK_ERR = 6;

export function summarize(pairs: Pair[]): Summary {
  const ranked = rankHypotheses(pairs);
  const directErr = pairs.reduce((s, p) => s + dist(p.expected, p.observed), 0) / Math.max(1, pairs.length);
  const get = (id: string) => pairs.find((p) => p.id === id);
  const black = get('cinza0') ? luma(get('cinza0')!.observed) : NaN;
  const white = get('cinza255') ? luma(get('cinza255')!.observed) : NaN;
  const colored = pairs.filter((p) => p.kind !== 'cinza' && chroma(p.expected) > 40);
  const saturation =
    colored.reduce((s, p) => s + chroma(p.observed), 0) / Math.max(1, colored.reduce((s, p) => s + chroma(p.expected), 0));
  const bias = [0, 1, 2].map(
    (c) => pairs.reduce((s, p) => s + (p.observed[c] - p.expected[c]), 0) / Math.max(1, pairs.length),
  ) as RGB;
  const dark = [0, 4, 8, 12, 16, 20, 24].map((v) => get(`cinza${v}`)).filter(Boolean) as Pair[];
  let darkStepsDistinct = dark.length ? 1 : 0;
  for (let i = 1; i < dark.length; i++) if (luma(dark[i].observed) - luma(dark[i - 1].observed) >= 1.5) darkStepsDistinct++;

  const best = ranked[0];
  let verdict: Summary['verdict'];
  let verdictText: string;
  if (directErr < OK_ERR) {
    verdict = 'ok';
    verdictText = 'Cores iguais ao original até este ponto da cadeia.';
  } else if (best.err < OK_ERR && best.err < directErr * 0.6 && !best.h.label.startsWith('sem erro')) {
    verdict = 'conversao';
    verdictText = `A diferença é explicada por conversão de cor: ${best.h.label}.`;
  } else {
    verdict = 'processamento';
    verdictText =
      'A diferença NÃO é explicada por matriz/intervalo de cores: indica processamento de imagem (filtro, realce, ' +
      'balanço de branco, exposição automática, LUT) ou compressão forte.';
  }
  return { ranked, directErr, black, white, saturation, bias, darkStepsDistinct, verdict, verdictText };
}

/** Modulação de uma zona de nitidez a partir de amostras de luma/croma ao longo dela (0 = borrado, 1 = perfeito). */
export function modulation(samples: number[], kind: SharpZone['kind']): number {
  if (samples.length < 4) return NaN;
  const s = [...samples].sort((a, b) => a - b);
  const lo = s[Math.floor(s.length * 0.1)];
  const hi = s[Math.ceil(s.length * 0.9) - 1];
  return Math.max(0, Math.min(1, (hi - lo) / (kind === 'luma' ? 255 : 510)));
}

// ---------------------------------------------------------------- desenho

/** Desenha o padrão completo (1080×1920) no contexto, em pixels exatos. */
export function drawPattern(ctx: CanvasRenderingContext2D, frame: number, fps: number): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, PATTERN_W, PATTERN_H);

  // marcadores
  ctx.fillStyle = '#ffffff';
  const f = FIDUCIALS.size;
  for (const [cx, cy] of [FIDUCIALS.tl, [FIDUCIALS.br[0], FIDUCIALS.tl[1]], [FIDUCIALS.tl[0], FIDUCIALS.br[1]], FIDUCIALS.br])
    ctx.fillRect(cx - f / 2, cy - f / 2, f, f);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 34px system-ui, "Segoe UI", sans-serif';
  ctx.fillText('Snake Live · padrão de diagnóstico de cor', 80, 22);
  ctx.font = '24px system-ui, "Segoe UI", sans-serif';
  ctx.fillStyle = '#aeb6bf';
  ctx.fillText(`quadro ${frame} · ${fps.toFixed(0)} FPS no navegador · 1080×1920 esperado`, 80, 66);

  // barra de movimento (fluidez): um bloco que atravessa a largura em 2 s
  ctx.fillStyle = '#1b2230';
  ctx.fillRect(30, 120, PATTERN_W - 60, 70);
  const pos = ((frame % 120) / 120) * (PATTERN_W - 60 - 60);
  ctx.fillStyle = '#e3ad2f';
  ctx.fillRect(30 + Math.round(pos), 120, 60, 70);
  // contador binário (cada quadro muda) para detectar quadros repetidos
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = (frame >> i) & 1 ? '#ffffff' : '#000000';
    ctx.fillRect(PATTERN_W - 60 - i * 26, 196, 22, 22);
  }

  // amostras de cor
  ctx.font = '20px system-ui, "Segoe UI", sans-serif';
  for (const p of PATCHES) {
    ctx.fillStyle = p.hex;
    ctx.fillRect(p.x, p.y, p.w, p.h);
    if (p.kind === 'cinza' && p.id.startsWith('cinza')) {
      ctx.fillStyle = '#aeb6bf';
      ctx.font = '16px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(p.label, p.x + 6, p.y + p.h + 6);
    } else {
      ctx.fillStyle = '#d1d5db';
      ctx.font = '20px system-ui, "Segoe UI", sans-serif';
      ctx.fillText(`${p.label}  ${p.hex}`, p.x, p.y + p.h + 6);
    }
  }

  // nitidez
  for (const z of SHARP_ZONES) {
    const [a, b] = z.kind === 'luma' ? ['#000000', '#ffffff'] : ['#ff0000', '#0000ff'];
    const n = z.dir === 'v' ? z.w : z.h;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = Math.floor(i / z.period) % 2 ? b : a;
      if (z.dir === 'v') ctx.fillRect(z.x + i, z.y, 1, z.h);
      else ctx.fillRect(z.x, z.y + i, z.w, 1);
    }
    ctx.fillStyle = '#d1d5db';
    ctx.font = '20px system-ui, "Segoe UI", sans-serif';
    ctx.fillText(z.label, z.x, z.y + z.h + 6);
  }

  // textos nas cores do jogo sobre o fundo do tabuleiro
  const ty = 1640;
  ctx.fillStyle = '#0d121c';
  ctx.fillRect(30, ty, PATTERN_W - 60, 200);
  const texts: Array<[string, string, number]> = [
    ['#ffffff', 'Pontuação 12.345 — @espectador', 40],
    ['#e3ad2f', 'Cobra dourada · Maçã +10', 32],
    ['#ff6b6b', 'Bomba! −50  ·  texto de 24 px', 24],
    ['#d1d5db', 'Texto fino de 16 px para avaliar a nitidez do TikTok LIVE Studio', 16],
  ];
  let yy = ty + 14;
  for (const [c, t, size] of texts) {
    ctx.fillStyle = c;
    ctx.font = `600 ${size}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillText(t, 50, yy);
    yy += size + 16;
  }
  ctx.restore();
}
