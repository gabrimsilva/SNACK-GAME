import type { Cell, GameState } from '../engine/types';
import type { EffectsController } from './effects';
import type { FloatingScores } from './FloatingScores';
import { SPECIAL_ICONS } from './specialIcons';
import { theme } from './theme';
import { TongueAnimator } from './tongue';

export interface RenderOptions {
  showPath: boolean;
  /** Camada de pontuação flutuante (opcional). */
  floating?: FloatingScores;
  /** Efeitos (tremor, flash, cor metálica, partículas). */
  effects?: EffectsController;
  /** Pixels internos do canvas por pixel CSS (para o tremor em px reais). */
  pxPerCss?: number;
}

/** Cores metálicas usadas no impacto da bomba. */
const METAL = { head: '#aeb6bf', tail: '#7f8892', outline: '#3c4249' };

interface Pt {
  x: number;
  y: number;
}

/**
 * Renderizador puro de Canvas 2D. Recebe o estado e desenha — não
 * contém regra de jogo. Interpola cabeça e cauda entre passos (alpha).
 */
export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;
  private px = 0;
  private tongue = new TongueAnimator();
  private now = 0;
  /** 0..1 — mistura dourado → cinza metálico. */
  private tint = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível');
    this.ctx = ctx;
  }

  /** Define a resolução interna (pixels reais) do canvas quadrado. */
  resize(pixels: number): void {
    const p = Math.max(1, Math.round(pixels));
    if (p === this.px) return;
    this.px = p;
    this.canvas.width = p;
    this.canvas.height = p;
  }

  render(state: Readonly<GameState>, alpha: number, timeMs: number, opts: RenderOptions): void {
    const { ctx } = this;
    const { width: w, height: h } = state.config;
    const size = this.px || this.canvas.width;
    const cs = size / Math.max(w, h);

    this.now = timeMs;
    const fx = opts.effects;
    this.tint = fx ? fx.tint(timeMs) : 0;
    const shake = fx ? fx.shake(timeMs) : { x: 0, y: 0 };
    const k = opts.pxPerCss ?? 1;

    ctx.clearRect(0, 0, size, size);
    // Fundo fixo: o tremor move só o conteúdo do tabuleiro, nunca a interface.
    ctx.fillStyle = theme.boardBg;
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(shake.x * k, shake.y * k);
    this.drawBoard(w, h, cs);

    const center = (c: Cell): Pt => ({ x: ((c % w) + 0.5) * cs, y: (Math.floor(c / w) + 0.5) * cs });

    for (const b of state.bombs.values()) {
      this.drawBomb(center(b.cell), cs, timeMs, b.ttl);
      if (b.origin === 'gift') this.drawGiftRing(center(b.cell), cs, timeMs);
    }
    for (const a of state.apples) {
      this.drawApple(center(a), cs, timeMs, a);
      if (state.appleOrigin.get(a) === 'gift') this.drawGiftRing(center(a), cs, timeMs);
    }
    if (state.special) {
      const p = center(state.special.cell);
      SPECIAL_ICONS[state.special.kind](ctx, p.x, p.y, cs, timeMs);
    }

    if (opts.showPath && state.lastDecision && state.phase === 'running') {
      this.drawPath(state.snake[0], state.lastDecision.path, center, cs);
    }

    this.drawSnake(state, alpha, center, cs);
    fx?.drawParticles(ctx, timeMs, cs);
    opts.floating?.draw(ctx, timeMs, cs);
    ctx.restore();

    // Flash discreto sobre o tabuleiro (limitado em frequência).
    const flash = fx ? fx.flash(timeMs) : 0;
    if (flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${flash.toFixed(3)})`;
      ctx.fillRect(0, 0, size, size);
    }
  }

  private snakeColor(gold: string, metal: string): string {
    return this.tint > 0 ? mixHex(gold, metal, this.tint) : gold;
  }

  private drawBoard(w: number, h: number, cs: number): void {
    const { ctx } = this;
    ctx.fillStyle = theme.boardBg;
    ctx.fillRect(0, 0, w * cs, h * cs);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? theme.boardTileA : theme.boardTileB;
        ctx.fillRect(x * cs, y * cs, cs, cs);
      }
    }
    ctx.strokeStyle = theme.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < w; i++) {
      ctx.moveTo(i * cs, 0);
      ctx.lineTo(i * cs, h * cs);
    }
    for (let i = 1; i < h; i++) {
      ctx.moveTo(0, i * cs);
      ctx.lineTo(w * cs, i * cs);
    }
    ctx.stroke();
  }

  private drawApple(p: Pt, cs: number, t: number, seed: number): void {
    const { ctx } = this;
    const bob = 1 + Math.sin(t / 380 + seed) * 0.04;
    const r = cs * 0.34 * bob;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 60, 60, 0.45)';
    ctx.shadowBlur = cs * 0.35;
    const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, theme.appleLight);
    g.addColorStop(1, theme.appleDark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y + r * 0.05, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // cabinho e folha
    ctx.strokeStyle = theme.appleStem;
    ctx.lineWidth = Math.max(1, cs * 0.06);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - r * 0.75);
    ctx.lineTo(p.x + r * 0.1, p.y - r * 1.15);
    ctx.stroke();
    ctx.fillStyle = theme.appleLeaf;
    ctx.beginPath();
    ctx.ellipse(p.x + r * 0.38, p.y - r * 1.0, r * 0.3, r * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // brilho
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(p.x - r * 0.38, p.y - r * 0.3, r * 0.18, r * 0.11, -0.7, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Anel discreto que identifica itens pedidos pelos espectadores (comandos do chat). */
  private drawGiftRing(p: Pt, cs: number, t: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = theme.giftRing;
    ctx.lineWidth = Math.max(1, cs * 0.045);
    ctx.setLineDash([cs * 0.12, cs * 0.1]);
    ctx.lineDashOffset = -t / 60;
    ctx.beginPath();
    ctx.arc(p.x, p.y, cs * 0.47, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawBomb(p: Pt, cs: number, t: number, ttl: number): void {
    const { ctx } = this;
    const expiring = Number.isFinite(ttl) && ttl < 30;
    if (expiring && Math.floor(t / 120) % 2 === 0) ctx.globalAlpha = 0.45;

    const r = cs * 0.33;
    ctx.fillStyle = theme.bombWarn;
    ctx.beginPath();
    ctx.arc(p.x, p.y, cs * 0.48, 0, Math.PI * 2);
    ctx.fill();

    const g = ctx.createRadialGradient(p.x - r * 0.4, p.y - r * 0.4, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, theme.bombLight);
    g.addColorStop(1, theme.bombDark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y + r * 0.1, r, 0, Math.PI * 2);
    ctx.fill();

    // pavio
    ctx.strokeStyle = theme.bombFuse;
    ctx.lineWidth = Math.max(1, cs * 0.06);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x + r * 0.45, p.y - r * 0.65);
    ctx.quadraticCurveTo(p.x + r * 0.9, p.y - r * 1.2, p.x + r * 0.6, p.y - r * 1.35);
    ctx.stroke();

    // faísca
    const flicker = 0.7 + Math.sin(t / 60 + p.x) * 0.3;
    ctx.save();
    ctx.shadowColor = theme.bombSpark;
    ctx.shadowBlur = cs * 0.4;
    ctx.fillStyle = theme.bombSpark;
    ctx.beginPath();
    ctx.arc(p.x + r * 0.6, p.y - r * 1.35, cs * 0.07 * flicker + cs * 0.02, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private drawPath(head: Cell, path: Cell[], center: (c: Cell) => Pt, cs: number): void {
    if (path.length === 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = theme.path;
    ctx.lineWidth = Math.max(1, cs * 0.1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([cs * 0.15, cs * 0.25]);
    ctx.beginPath();
    const h = center(head);
    ctx.moveTo(h.x, h.y);
    for (const c of path) {
      const p = center(c);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawSnake(state: Readonly<GameState>, alpha: number, center: (c: Cell) => Pt, cs: number): void {
    const { ctx } = this;
    const body = state.snake;
    if (body.length === 0) return;
    const a = Math.max(0, Math.min(1, alpha));
    const dead = state.phase === 'lost';

    // Pontos da polilinha: cabeça interpolada → corpo → cauda interpolada.
    const headPt = lerp(center(state.prevHead), center(body[0]), a);
    const pts: Pt[] = [headPt];
    for (let i = 1; i < body.length; i++) pts.push(center(body[i]));
    const tailCell = body[body.length - 1];
    // Retração da cauda: percorre as células removidas no último passo (1 num
    // passo normal, várias ao consumir bomba) e encolhe suavemente com alpha.
    const retracted = state.retracted ?? (state.removedTail !== null ? [state.removedTail] : []);
    let remaining = body.length === 1 ? 0 : (1 - a) * retracted.length;
    if (body.length === 1) pts.push(headPt);
    let prevPt = center(tailCell);
    for (const r of retracted) {
      if (remaining <= 0) break;
      const rp = center(r);
      if (remaining >= 1) {
        pts.push(rp);
        prevPt = rp;
        remaining -= 1;
      } else {
        pts.push(lerp(prevPt, rp, remaining));
        remaining = 0;
      }
    }


    const width = cs * 0.78;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // contorno externo dourado-escuro com sombra projetada curta (sem glow)
    ctx.shadowColor = theme.snakeDropShadow;
    ctx.shadowBlur = cs * 0.08;
    ctx.shadowOffsetY = cs * 0.05;
    ctx.strokeStyle = dead ? '#3d1111' : this.snakeColor(theme.snakeOutline, METAL.outline);
    ctx.lineWidth = width + cs * 0.13;
    strokePolyline(ctx, pts);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // corpo com degradê cabeça → cauda (segmento a segmento)
    ctx.lineWidth = width;
    const n = pts.length - 1;
    for (let i = n - 1; i >= 0; i--) {
      const tpos = n <= 1 ? 0 : i / (n - 1);
      ctx.strokeStyle = dead
        ? theme.snakeDead
        : this.tint > 0
          ? mixHex(mixToHex(theme.snakeHead, METAL.head, this.tint), mixToHex(theme.snakeTail, METAL.tail, this.tint), tpos)
          : mixHex(theme.snakeHead, theme.snakeTail, tpos);
      ctx.beginPath();
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
      ctx.stroke();
    }
    if (n === 0 || (pts.length === 2 && pts[0].x === pts[1].x && pts[0].y === pts[1].y)) {
      ctx.fillStyle = dead ? theme.snakeDead : this.snakeColor(theme.snakeHead, METAL.head);
      ctx.beginPath();
      ctx.arc(headPt.x, headPt.y, width / 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // sombreamento inferior + reflexo fosco sutil (volume sem brilho neon)
    ctx.strokeStyle = theme.snakeShade;
    ctx.lineWidth = width * 0.35;
    strokePolyline(ctx, pts.map((p) => ({ x: p.x + cs * 0.1, y: p.y + cs * 0.1 })));
    ctx.strokeStyle = dead ? 'rgba(255,200,200,0.08)' : theme.snakeHighlight;
    ctx.lineWidth = width * 0.2;
    strokePolyline(ctx, pts.map((p) => ({ x: p.x - cs * 0.09, y: p.y - cs * 0.09 })));
    ctx.restore();

    this.drawHead(state, headPt, pts, cs, dead);
  }

  private drawHead(state: Readonly<GameState>, headPt: Pt, pts: Pt[], cs: number, dead: boolean): void {
    const { ctx } = this;
    const w = state.config.width;
    // direção: do pescoço para a cabeça
    let dx = 1;
    let dy = 0;
    const neck = pts.length > 2 ? pts[1] : null;
    if (neck && (neck.x !== headPt.x || neck.y !== headPt.y)) {
      dx = headPt.x - neck.x;
      dy = headPt.y - neck.y;
    } else if (state.snake.length >= 1 && state.prevHead !== state.snake[0]) {
      dx = (state.snake[0] % w) - (state.prevHead % w);
      dy = Math.floor(state.snake[0] / w) - Math.floor(state.prevHead / w);
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const px = -dy;
    const py = dx;

    const r = cs * 0.43;
    // Língua bifurcada: desenhada antes da cabeça (a base fica escondida).
    const ext = dead || state.phase !== 'running' ? 0 : this.tongue.extension(this.now);
    if (ext > 0.02) {
      const base = r * 0.75;
      const len = cs * 0.42 * ext;
      const bx = headPt.x + dx * base;
      const by = headPt.y + dy * base;
      const tx = bx + dx * len;
      const ty = by + dy * len;
      const fork = cs * 0.12 * ext;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const tonguePath = () => {
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(tx, ty);
        // ponta bifurcada (±30°)
        for (const side of [-1, 1]) {
          const ang = Math.atan2(dy, dx) + side * 0.52;
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx + Math.cos(ang) * fork, ty + Math.sin(ang) * fork);
        }
      };
      // contorno escuro fino + traço vermelho: legível sem brilho
      ctx.strokeStyle = theme.tongueEdge;
      ctx.lineWidth = Math.max(1.5, cs * 0.07);
      tonguePath();
      ctx.stroke();
      ctx.strokeStyle = theme.tongue;
      ctx.lineWidth = Math.max(1, cs * 0.042);
      tonguePath();
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = dead ? '#3d1111' : this.snakeColor(theme.snakeOutline, METAL.outline);
    ctx.beginPath();
    ctx.arc(headPt.x, headPt.y, r + cs * 0.065, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = dead ? theme.snakeDead : this.snakeColor(theme.snakeHead, METAL.head);
    ctx.beginPath();
    ctx.arc(headPt.x, headPt.y, r, 0, Math.PI * 2);
    ctx.fill();

    const eyeOff = cs * 0.17;
    const eyeFwd = cs * 0.12;
    for (const side of [-1, 1]) {
      const ex = headPt.x + dx * eyeFwd + px * eyeOff * side;
      const ey = headPt.y + dy * eyeFwd + py * eyeOff * side;
      ctx.fillStyle = theme.eyeWhite;
      ctx.beginPath();
      ctx.arc(ex, ey, cs * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = theme.eyePupil;
      if (dead) {
        ctx.strokeStyle = theme.eyePupil;
        ctx.lineWidth = Math.max(1, cs * 0.03);
        const k = cs * 0.05;
        ctx.beginPath();
        ctx.moveTo(ex - k, ey - k);
        ctx.lineTo(ex + k, ey + k);
        ctx.moveTo(ex + k, ey - k);
        ctx.lineTo(ex - k, ey + k);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(ex + dx * cs * 0.035, ey + dy * cs * 0.035, cs * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function strokePolyline(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) ctx.lineTo(pts[0].x + 0.01, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

/** Mistura de duas cores hex, devolvendo hex (para encadear misturas). */
function mixToHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => {
    const ca = (pa >> shift) & 255;
    const cb = (pb >> shift) & 255;
    return Math.round(ca + (cb - ca) * t);
  };
  return '#' + [ch(16), ch(8), ch(0)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => {
    const ca = (pa >> shift) & 255;
    const cb = (pb >> shift) & 255;
    return Math.round(ca + (cb - ca) * t);
  };
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
