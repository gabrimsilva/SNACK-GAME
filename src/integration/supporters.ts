import { DEFAULT_RULES, type LiveEvent, type MappingRules } from './liveEvents';

/** Participante da live (estrutura pronta para os dados reais do TikTok). */
export interface SupporterEntry {
  id: string;
  name: string;
  avatarUrl?: string;
  /** Valor total dos presentes (moedas) na rodada. */
  coins: number;
  /** Quantidade de presentes enviados. */
  gifts: number;
  /** Curtidas na rodada. */
  likes: number;
}

/**
 * Acumula o apoio de cada espectador por rodada. Alimentado apenas pelos
 * eventos que chegam pela LiveBridge — hoje só a fonte SIMULADA (ambiente de
 * testes); amanhã o adaptador real do TikTok. Sem eventos, os rankings ficam
 * vazios: nada é inventado na transmissão.
 */
export class SupporterTracker {
  private entries = new Map<string, SupporterEntry>();

  constructor(private readonly rules: MappingRules = DEFAULT_RULES) {}

  record(event: LiveEvent): void {
    const id = event.userId ?? event.user;
    let e = this.entries.get(id);
    if (!e) {
      e = { id, name: event.user, avatarUrl: event.avatarUrl, coins: 0, gifts: 0, likes: 0 };
      this.entries.set(id, e);
    }
    if (event.avatarUrl) e.avatarUrl = event.avatarUrl;
    e.name = event.user;
    if (event.kind === 'gift') {
      const repeat = Math.max(1, event.repeat);
      e.gifts += repeat;
      e.coins += (this.rules.giftCoins[event.gift] ?? 1) * repeat;
    } else if (event.kind === 'like') {
      e.likes += Math.max(0, event.count);
    }
  }

  /** Nova rodada: zera os rankings. */
  resetRound(): void {
    this.entries.clear();
  }

  topSupporters(limit = 5): SupporterEntry[] {
    return [...this.entries.values()]
      .filter((e) => e.coins > 0)
      .sort((a, b) => b.coins - a.coins || b.gifts - a.gifts || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  topLikes(limit = 5): SupporterEntry[] {
    return [...this.entries.values()]
      .filter((e) => e.likes > 0)
      .sort((a, b) => b.likes - a.likes || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  topSupporter(): SupporterEntry | null {
    return this.topSupporters(1)[0] ?? null;
  }
}
