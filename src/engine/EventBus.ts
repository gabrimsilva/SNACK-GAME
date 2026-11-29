type Handler<E> = (event: E) => void;

/** Barramento de eventos mínimo e tipado. */
export class EventBus<E extends { type: string }> {
  private handlers = new Set<Handler<E>>();

  on(handler: Handler<E>): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  emit(event: E): void {
    for (const h of this.handlers) {
      try {
        h(event);
      } catch (err) {
        console.error('[EventBus] handler falhou', err);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
