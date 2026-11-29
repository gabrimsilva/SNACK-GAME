import type { GiftCatalogEntry, NormalizedLiveEvent } from '../../src/integration/liveProtocol';
import { StreamOfflineError, type LiveProvider, type ProviderAvailability, type ProviderHandlers } from './LiveProvider';

/**
 * Provedor roteirizado para testes (sem rede). Permite simular: perfil fora do
 * ar, quedas de conexão, fim de transmissão, catálogo e eventos.
 */
export class MockProvider implements LiveProvider {
  readonly name = 'mock';
  live = true;
  failConnect: Error | null = null;
  connectCalls = 0;
  disconnectCalls = 0;
  connected = false;
  catalog: GiftCatalogEntry[] = [];
  private handlers: ProviderHandlers | null = null;

  async availability(): Promise<ProviderAvailability> {
    return { ok: true, note: 'Provedor de testes (sem rede).' };
  }

  async connect(_username: string, handlers: ProviderHandlers) {
    this.connectCalls++;
    if (this.failConnect) throw this.failConnect;
    if (!this.live) throw new StreamOfflineError();
    this.handlers = handlers;
    this.connected = true;
    return { roomId: 'room-123', viewerCount: 42 };
  }

  async disconnect() {
    this.disconnectCalls++;
    this.connected = false;
    this.handlers = null;
  }

  async fetchGifts() {
    return this.catalog;
  }

  // ---- controles de teste
  emit(e: NormalizedLiveEvent) {
    this.handlers?.onEvent(e);
  }
  drop(reason = 'rede') {
    const h = this.handlers;
    this.connected = false;
    this.handlers = null;
    h?.onDisconnected(reason);
  }
  endStream() {
    this.handlers?.onStreamEnd();
  }
}
