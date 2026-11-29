import type { GiftCatalogEntry, NormalizedLiveEvent } from '../../src/integration/liveProtocol';

/** Usuário não está transmitindo agora (não é erro: aguardar). */
export class StreamOfflineError extends Error {
  constructor(message = 'O perfil não está transmitindo agora.') {
    super(message);
    this.name = 'StreamOfflineError';
  }
}

export interface ProviderHandlers {
  onEvent(e: NormalizedLiveEvent): void;
  /** Conexão caiu (rede, servidor). O serviço decide se reconecta. */
  onDisconnected(reason: string): void;
  onStreamEnd(): void;
  onError(err: Error): void;
}

export interface ProviderAvailability {
  ok: boolean;
  /** Explicação (ex.: biblioteca não instalada, termos, chave ausente). */
  note?: string;
}

/**
 * Fonte de eventos de uma transmissão. Implementações:
 * - ConnectorProvider: tiktok-live-connector (opcional, não oficial);
 * - MockProvider: testes automatizados;
 * - futuramente: uma API oficial do TikTok, se disponibilizada.
 */
export interface LiveProvider {
  readonly name: string;
  /** Exige @username para conectar (padrão: sim). */
  readonly needsUsername?: boolean;
  /**
   * Silêncio prolongado é normal (ex.: TikFinity aberto sem transmissão):
   * o monitor de saúde não reconecta por falta de eventos.
   */
  readonly silenceIsNormal?: boolean;
  availability(): Promise<ProviderAvailability>;
  /** Conecta à LIVE do perfil. Lança StreamOfflineError se não estiver ao vivo. */
  connect(username: string, handlers: ProviderHandlers): Promise<{ roomId?: string; viewerCount?: number }>;
  disconnect(): Promise<void>;
  /** Catálogo de presentes disponível para a sala conectada (dados reais). */
  fetchGifts(): Promise<GiftCatalogEntry[]>;
}
