import type { GameCommand } from '../engine/types';

/**
 * Eventos genéricos de uma transmissão ao vivo. O formato é neutro:
 * um futuro adaptador do TikTok (via servidor Node.js + WebSocket)
 * só precisa produzir estes objetos.
 */
/** Dados de perfil opcionais (o adaptador do TikTok preencherá). */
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

export interface GiftRule {
  apples?: number;
  bombs?: number;
}

export interface MappingRules {
  likesPerApple: number;
  followApples: number;
  shareApples: number;
  gifts: Record<string, GiftRule>;
  /** Valor (moedas) de cada presente — usado no ranking TOP SUPPORTERS. */
  giftCoins: Record<string, number>;
  /** Comandos de chat, ex.: "!maca" → maçã. */
  chatCommands: Record<string, GiftRule>;
}

export const DEFAULT_RULES: MappingRules = {
  likesPerApple: 5,
  followApples: 3,
  shareApples: 5,
  gifts: {
    rosa: { apples: 3 },
    coracao: { apples: 10 },
    galaxia: { apples: 30 },
    caveira: { bombs: 3 },
    dinamite: { bombs: 10 },
  },
  giftCoins: {
    rosa: 1,
    coracao: 5,
    galaxia: 1000,
    caveira: 10,
    dinamite: 50,
  },
  chatCommands: {
    '!maca': { apples: 1 },
    '!bomba': { bombs: 1 },
  },
};

/** Traduz um evento da live em comandos do motor (função pura). */
export function mapLiveEvent(e: LiveEvent, rules: MappingRules = DEFAULT_RULES): GameCommand[] {
  const source = `${e.kind}:${e.user}`;
  const fromRule = (r: GiftRule | undefined, mult = 1): GameCommand[] => {
    if (!r) return [];
    const out: GameCommand[] = [];
    if (r.apples) out.push({ type: 'ADD_APPLES', count: r.apples * mult, source });
    if (r.bombs) out.push({ type: 'ADD_BOMBS', count: r.bombs * mult, source });
    return out;
  };

  switch (e.kind) {
    case 'like': {
      const apples = Math.floor(e.count / Math.max(1, rules.likesPerApple));
      return apples > 0 ? [{ type: 'ADD_APPLES', count: apples, source }] : [];
    }
    case 'follow':
      return [{ type: 'ADD_APPLES', count: rules.followApples, source }];
    case 'share':
      return [{ type: 'ADD_APPLES', count: rules.shareApples, source }];
    case 'gift':
      return fromRule(rules.gifts[e.gift], Math.max(1, e.repeat));
    case 'comment':
      return fromRule(rules.chatCommands[e.text.trim().toLowerCase()]);
  }
}

export function describeLiveEvent(e: LiveEvent): string {
  switch (e.kind) {
    case 'like':
      return `curtiu ${e.count}x`;
    case 'follow':
      return 'começou a seguir';
    case 'share':
      return 'compartilhou a live';
    case 'gift':
      return `enviou ${e.gift}${e.repeat > 1 ? ` x${e.repeat}` : ''}`;
    case 'comment':
      return `comentou "${e.text}"`;
  }
}
