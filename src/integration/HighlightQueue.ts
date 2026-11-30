import type { LiveOrigin } from './liveProtocol';

/** Destaque visual de um espectador (comando do chat ou presente, se ligado). */
export interface Highlight {
  id: number;
  origin: LiveOrigin;
  userId: string;
  displayName: string;
  avatarUrl?: string;
  action: 'APPLE' | 'BOMB';
  /** Itens gerados no jogo (somados se o mesmo destaque ainda estiver na fila). */
  items: number;
  /** Presente (quando o destaque vem de um presente). */
  giftName?: string;
  giftImageUrl?: string;
  /** Unidades do presente (somadas em combos). */
  units?: number;
}

/**
 * Fila visual de destaques: um por vez, sem sobreposição. Comandos do mesmo
 * espectador/ação ainda na fila (ou na tela) são somados em vez de empilhar
 * notificações.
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
    const same = (x: Highlight) =>
      x.userId === h.userId && x.action === h.action && x.origin === h.origin && x.giftName === h.giftName;
    const addUnits = (x: Highlight) => {
      if (h.units !== undefined) x.units = (x.units ?? 0) + h.units;
    };
    if (this.shown && now < this.shown.until && same(this.shown.item)) {
      this.shown.item.items += h.items;
      addUnits(this.shown.item);
      this.shown.until = Math.max(this.shown.until, now + this.durationMs * 0.6);
      return;
    }
    const queued = this.queue.find(same);
    if (queued) {
      queued.items += h.items;
      addUnits(queued);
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
