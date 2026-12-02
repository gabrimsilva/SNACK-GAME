import type { LiveOrigin } from './liveProtocol';

/** Destaque visual de um espectador que usou um comando gratuito do chat. */
export interface Highlight {
  id: number;
  origin: LiveOrigin;
  userId: string;
  displayName: string;
  avatarUrl?: string;
  action: 'APPLE' | 'BOMB';
  /** Itens gerados no jogo (somados se o mesmo destaque ainda estiver na fila). */
  items: number;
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
    const same = (x: Highlight) => x.userId === h.userId && x.action === h.action && x.origin === h.origin;
    if (this.shown && now < this.shown.until && same(this.shown.item)) {
      this.shown.item.items += h.items;
      this.shown.until = Math.max(this.shown.until, now + this.durationMs * 0.6);
      return;
    }
    const queued = this.queue.find(same);
    if (queued) {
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
