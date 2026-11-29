import { Rng } from '../engine/rng';

/** Filtro passa-faixa biquad (RBJ), aplicado in-place num trecho. */
function bandpass(buf: Float32Array, start: number, end: number, freq: number, q: number, sampleRate: number): void {
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * Math.cos(w0)) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = start; i < end; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

/** Passa-altas de 1 polo (remove "tump" grave que soa como pancada). */
function highpass(buf: Float32Array, cutoff: number, sampleRate: number): void {
  const rc = 1 / (2 * Math.PI * cutoff);
  const dt = 1 / sampleRate;
  const k = rc / (rc + dt);
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < buf.length; i++) {
    const y = k * (prevY + buf[i] - prevX);
    prevX = buf[i];
    prevY = y;
    buf[i] = y;
  }
}

function normalize(out: Float32Array, sampleRate: number, peakTarget: number, fadeInMs: number, fadeOutMs: number): void {
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = peak > 0 ? peakTarget / peak : 1;
  const fin = Math.max(1, Math.floor((sampleRate * fadeInMs) / 1000));
  const fout = Math.max(1, Math.floor((sampleRate * fadeOutMs) / 1000));
  const n = out.length;
  for (let i = 0; i < n; i++) {
    let f = 1;
    if (i < fin) f = i / fin;
    if (i > n - fout) f = Math.min(f, (n - i) / fout);
    out[i] *= k * f;
  }
}

/**
 * Mordida crocante de maçã ("CROCK"), sintetizada sem arquivos externos.
 * Camadas:
 *  1. fraturas fibrosas — dezenas de micro-estalos de ruído filtrado em
 *     passa-faixa agudo (1,8–5,2 kHz), em dois aglomerados: a mordida e o
 *     "crack" de quebra logo depois;
 *  2. textura crocante — ruído com ganho granulado (sample-and-hold) em
 *     torno de 2,6 kHz;
 *  3. suco — ruído úmido e suave em ~1,1 kHz.
 * Um passa-altas em 350 Hz elimina o grave de "pancada". 130–210 ms.
 */
export function synthesizeCrunch(sampleRate: number, seed = 1): Float32Array {
  const rng = new Rng(seed * 7919 + 13);
  const duration = 0.13 + rng.next() * 0.08;
  const n = Math.floor(sampleRate * duration);
  const out = new Float32Array(n);
  const grainBuf = new Float32Array(n);

  // 1) Fraturas fibrosas
  const clusters: Array<[number, number, number]> = [
    // [início s, espalhamento s, quantidade]
    [0.002, 0.045, 18 + rng.int(8)],
    [0.05 + rng.next() * 0.03, 0.06, 10 + rng.int(8)],
  ];
  for (const [t0, spread, count] of clusters) {
    for (let g = 0; g < count; g++) {
      const t = t0 + Math.pow(rng.next(), 1.6) * spread;
      const start = Math.floor(t * sampleRate);
      const len = Math.floor(sampleRate * (0.0006 + rng.next() * 0.0022));
      if (start >= n) continue;
      const end = Math.min(n, start + len * 3);
      grainBuf.fill(0, start, end);
      const amp = (0.35 + rng.next() * 0.65) * Math.exp(-t * 14);
      for (let i = start; i < end; i++) {
        const k = i - start;
        grainBuf[i] = (rng.next() * 2 - 1) * Math.exp(-k / Math.max(1, len * 0.35));
      }
      bandpass(grainBuf, start, end, 1800 + rng.next() * 3400, 2.5 + rng.next() * 5, sampleRate);
      for (let i = start; i < end; i++) out[i] += grainBuf[i] * amp * 2.2;
    }
  }

  // 2) Textura crocante com ganho granulado
  const tex = new Float32Array(n);
  let hold = 0;
  let holdLeft = 0;
  for (let i = 0; i < n; i++) {
    if (holdLeft-- <= 0) {
      hold = rng.next() < 0.55 ? rng.next() : rng.next() * 0.15;
      holdLeft = Math.floor(sampleRate * (0.0008 + rng.next() * 0.0025));
    }
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.004) * Math.exp(-t * 26);
    tex[i] = (rng.next() * 2 - 1) * hold * env;
  }
  bandpass(tex, 0, n, 2600, 0.9, sampleRate);
  for (let i = 0; i < n; i++) out[i] += tex[i] * 0.9;

  // 3) Suco (úmido, suave)
  const juice = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.008) * Math.exp(-t * 18);
    juice[i] = (rng.next() * 2 - 1) * env;
  }
  bandpass(juice, 0, n, 1100, 1.3, sampleRate);
  for (let i = 0; i < n; i++) out[i] += juice[i] * 0.22;

  highpass(out, 350, sampleRate);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 1.2);
  normalize(out, sampleRate, 0.9, 1.2, 8);
  return out;
}

/**
 * Explosão curta da bomba (~320 ms): estouro de ruído com ataque rápido,
 * filtrado de forma a soar abafado (sem estrondo agressivo), mais um "tump"
 * grave com queda de afinação e uma cauda de ruído que se apaga.
 */
export function synthesizeExplosion(sampleRate: number, seed = 1): Float32Array {
  const rng = new Rng(seed * 104729 + 7);
  const n = Math.floor(sampleRate * 0.32);
  const out = new Float32Array(n);
  let phase = 0;
  let lp1 = 0;
  let lp2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const freq = 42 + 95 * Math.exp(-t * 20);
    phase += (2 * Math.PI * freq) / sampleRate;
    const thump = Math.sin(phase) * Math.exp(-t * 12);
    const noise = rng.next() * 2 - 1;
    // corte que desce com o tempo: estouro brilhante → rumor grave
    const k = 0.05 + 0.4 * Math.exp(-t * 30);
    lp1 += (noise - lp1) * k;
    lp2 += (lp1 - lp2) * k;
    const blast = lp2 * Math.min(1, t / 0.003) * Math.exp(-t * 9) * 2.4;
    out[i] = thump * 0.75 + blast;
  }
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * 1.3);
  normalize(out, sampleRate, 0.85, 1, 40);
  return out;
}

/** Alias mantido por compatibilidade. */
export const synthesizeImpact = synthesizeExplosion;

function tone(out: Float32Array, sampleRate: number, start: number, dur: number, freq: number, amp: number, decay: number): void {
  const s0 = Math.floor(start * sampleRate);
  const n = Math.floor(dur * sampleRate);
  for (let i = 0; i < n && s0 + i < out.length; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.006) * Math.exp(-t * decay);
    const v = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(2 * Math.PI * freq * 2 * t);
    out[s0 + i] += v * env * amp;
  }
}

/** Bipe suave da contagem regressiva (3, 2, 1). */
export function synthesizeCountTick(sampleRate: number): Float32Array {
  const out = new Float32Array(Math.floor(sampleRate * 0.18));
  tone(out, sampleRate, 0, 0.18, 660, 0.6, 22);
  normalize(out, sampleRate, 0.55, 2, 20);
  return out;
}

/** "GO!": acorde curto e luminoso, ainda suave. */
export function synthesizeGo(sampleRate: number): Float32Array {
  const out = new Float32Array(Math.floor(sampleRate * 0.42));
  for (const f of [880, 1108.7, 1318.5]) tone(out, sampleRate, 0, 0.42, f, 0.35, 9);
  normalize(out, sampleRate, 0.6, 2, 40);
  return out;
}

/** Vitória: arpejo ascendente (dó–mi–sol–dó) com brilho final. */
export function synthesizeVictory(sampleRate: number): Float32Array {
  const out = new Float32Array(Math.floor(sampleRate * 1.3));
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((f, k) => tone(out, sampleRate, k * 0.12, 0.9, f, 0.5, 4.5));
  for (const f of [1046.5, 1318.5, 1568]) tone(out, sampleRate, 0.5, 0.8, f, 0.22, 3.5);
  normalize(out, sampleRate, 0.75, 2, 120);
  return out;
}

/** Item especial gerador de bombas: varredura descendente + toque metálico. */
export function synthesizeSpecial(sampleRate: number): Float32Array {
  const n = Math.floor(sampleRate * 0.5);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const f = 900 * Math.exp(-t * 4) + 180;
    phase += (2 * Math.PI * f) / sampleRate;
    out[i] = Math.sin(phase) * Math.exp(-t * 5) * 0.5;
  }
  tone(out, sampleRate, 0.02, 0.45, 1760, 0.25, 8);
  tone(out, sampleRate, 0.02, 0.45, 2637, 0.12, 10);
  normalize(out, sampleRate, 0.6, 2, 60);
  return out;
}
