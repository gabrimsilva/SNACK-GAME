import { DEFAULT_RULES, type LiveEvent, type MappingRules } from './liveEvents';
import type { LiveOrigin, LiveUser } from './liveProtocol';

/** Participante da live (estrutura pronta para os dados reais do TikTok). */
export interface SupporterEntry {
  id: string;
  name: string;
  avatarUrl?: string;
  /**
   * Valor acumulado dos presentes, na unidade informada pelo provedor
   * (diamantes/moedas). 0 quando o provedor não informa valor.
   */
  coins: number;
  /** Quantidade de presentes enviados. */
  gifts: number;
  /** Curtidas atribuídas a este espectador. */
  likes: number;
}

export type RankingScope = 'round' | 'session';

/**
 * Acumula o apoio por espectador, separado por ORIGEM (REAL × SIMULATED) e por
 * ESCOPO (rodada × sessão de transmissão). Simulações nunca se misturam com
 * interações reais. Nada é inventado: sem eventos, os rankings ficam vazios.
 */
export class SupporterTracker {
  private data: Record<LiveOrigin, Record<RankingScope, Map<string, SupporterEntry>>> = {
    REAL: { round: new Map(), session: new Map() },
    SIMULATED: { round: new Map(), session: new Map() },
  };
  /** Origem usada quando nenhuma é informada (modo atual). */
  activeOrigin: LiveOrigin = 'SIMULATED';

  constructor(private readonly rules: MappingRules = DEFAULT_RULES) {}

  private touch(origin: LiveOrigin, u: { id: string; name: string; avatarUrl?: string }): SupporterEntry[] {
    const out: SupporterEntry[] = [];
    for (const scope of ['round', 'session'] as const) {
      const map = this.data[origin][scope];
      let e = map.get(u.id);
      if (!e) {
        e = { id: u.id, name: u.name, avatarUrl: u.avatarUrl, coins: 0, gifts: 0, likes: 0 };
        map.set(u.id, e);
      }
      e.name = u.name;
      if (u.avatarUrl) e.avatarUrl = u.avatarUrl;
      out.push(e);
    }
    return out;
  }

  /** Presente (unidades novas e valor informado pelo provedor). */
  recordGift(origin: LiveOrigin, user: LiveUser, units: number, value: number): void {
    for (const e of this.touch(origin, { id: user.userId, name: user.displayName, avatarUrl: user.avatarUrl })) {
      e.gifts += units;
      e.coins += value;
    }
  }

  recordLike(origin: LiveOrigin, user: LiveUser, count: number): void {
    for (const e of this.touch(origin, { id: user.userId, name: user.displayName, avatarUrl: user.avatarUrl })) {
      e.likes += Math.max(0, count);
    }
  }

  /** Compatibilidade: eventos do formato antigo (fonte simulada). */
  record(event: LiveEvent, origin: LiveOrigin = 'SIMULATED'): void {
    const u = { id: event.userId ?? event.user, name: event.user, avatarUrl: event.avatarUrl };
    if (event.kind === 'gift') {
      const repeat = Math.max(1, event.repeat);
      for (const e of this.touch(origin, u)) {
        e.gifts += repeat;
        e.coins += (this.rules.giftCoins[event.gift] ?? 1) * repeat;
      }
    } else if (event.kind === 'like') {
      for (const e of this.touch(origin, u)) e.likes += Math.max(0, event.count);
    } else {
      this.touch(origin, u);
    }
  }

  /** Nova rodada: zera os rankings da rodada (a sessão continua). */
  resetRound(): void {
    this.data.REAL.round.clear();
    this.data.SIMULATED.round.clear();
  }

  /** Nova transmissão: zera tudo daquela origem. */
  resetSession(origin: LiveOrigin): void {
    this.data[origin].round.clear();
    this.data[origin].session.clear();
  }

  private entries(scope: RankingScope, origin: LiveOrigin) {
    return [...this.data[origin][scope].values()];
  }

  topSupporters(limit = 5, scope: RankingScope = 'round', origin: LiveOrigin = this.activeOrigin): SupporterEntry[] {
    return this.entries(scope, origin)
      .filter((e) => e.gifts > 0)
      .sort((a, b) => b.coins - a.coins || b.gifts - a.gifts || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  topLikes(limit = 5, scope: RankingScope = 'round', origin: LiveOrigin = this.activeOrigin): SupporterEntry[] {
    return this.entries(scope, origin)
      .filter((e) => e.likes > 0)
      .sort((a, b) => b.likes - a.likes || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  topSupporter(scope: RankingScope = 'round', origin: LiveOrigin = this.activeOrigin): SupporterEntry | null {
    return this.topSupporters(1, scope, origin)[0] ?? null;
  }
}
