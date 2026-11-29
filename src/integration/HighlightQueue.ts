import type { LiveOrigin } from './liveProtocol';

/** Destaque visual de um espectador que enviou presente. */
export interface Highlight {
  id: number;
  origin: LiveOrigin;
  userId: string;
  displayName: string;
  avatarUrl?: string;
  giftId: string;
  giftName: string;
  giftImageUrl?: string;
  /** Presentes enviados (acumula em combos). */
  units: number;
  /** Itens gerados no jogo. */
  items: number;
  action: 'APPLE' | 'BOMB';
}

/**
 * Fila visual de destaques: um por vez, sem sobreposição. Combos do mesmo
 * espectador/presente ainda na fila (ou na tela) são somados em vez de
 * empilhar notificações.
 */
export class HighlightQueue {
  private queue: Highlight[] = [];
  private shown: { item: Highlight; until: number } | null = null;
  private seq = 0;

  constructor(
    public durationMs = 3200,
    public maxQueue = 30,
  ) {}

  push(h: Omit<Highlight, 'id'>, now: number): void {
    const same = (x: Highlight) => x.userId === h.userId && x.giftId === h.giftId && x.origin === h.origin;
    if (this.shown && now < this.shown.until && same(this.shown.item)) {
      this.shown.item.units += h.units;
      this.shown.item.items += h.items;
      this.shown.until = Math.max(this.shown.until, now + this.durationMs * 0.6);
      return;
    }
    const queued = this.queue.find(same);
    if (queued) {
      queued.units += h.units;
      queued.items += h.items;
      return;
    }
    this.queue.push({ ...h, id: ++this.seq });
    if (this.queue.length > this.maxQueue) this.queue.shift();
  }

  /** Destaque visível agora (avança a fila quando o atual expira). */
  current(now: number): Highlight | null {
    if (this.shown && now < this.shown.until) return this.shown.item;
    const next = this.queue.shift();
    this.shown = next ? { item: next, until: now + this.durationMs } : null;
    return next ?? null;
  }

  get pending(): number {
    return this.queue.length;
  }
}
