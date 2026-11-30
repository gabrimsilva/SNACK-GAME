import type { NormalizedLiveEvent } from './liveProtocol';

/**
 * Eventos da fonte SIMULADA (modo de testes). Viram eventos normalizados
 * marcados como SIMULATED e passam pelas MESMAS regras dos eventos reais
 * (LiveController): só comandos gratuitos do chat geram itens.
 */
/** Dados de perfil opcionais. */
export interface LiveUserInfo {
  /** Identificador estável do espectador (padrão: o próprio nome). */
  userId?: string;
  /** URL da foto de perfil. */
  avatarUrl?: string;
}

export type LiveEvent = LiveUserInfo &
  (
    | { kind: 'like'; user: string; count: number }
    | { kind: 'gift'; user: string; gift: string; repeat: number }
    | { kind: 'follow'; user: string }
    | { kind: 'share'; user: string }
    | { kind: 'comment'; user: string; text: string }
  );

export interface LiveEventSource {
  start(onEvent: (e: LiveEvent) => void): void;
  stop(): void;
}

/** Converte um evento simulado para o protocolo interno (sempre SIMULATED). */
export function toNormalized(e: LiveEvent, eventId: string, at: number): NormalizedLiveEvent {
  const base = { eventId, origin: 'SIMULATED' as const, at };
  const user = { userId: e.userId ?? e.user, username: e.user, displayName: e.user, avatarUrl: e.avatarUrl };
  switch (e.kind) {
    case 'like':
      return { ...base, type: 'like', user, count: e.count };
    case 'gift':
      return {
        ...base,
        type: 'gift',
        user,
        giftId: `sim:${e.gift}`,
        giftName: e.gift,
        repeatCount: Math.max(1, e.repeat),
        repeatEnd: true,
        streakable: false,
      };
    case 'follow':
      return { ...base, type: 'follow', user };
    case 'share':
      return { ...base, type: 'share', user };
    case 'comment':
      return { ...base, type: 'chat', user, comment: e.text };
  }
}
