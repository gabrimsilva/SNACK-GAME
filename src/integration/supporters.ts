import type { LiveOrigin, LiveUser } from './liveProtocol';

/** Participação de um espectador (somente interações gratuitas). */
export interface SupporterEntry {
  id: string;
  name: string;
  avatarUrl?: string;
  /** Comandos do chat aceitos (!maçã / !bomba). */
  commands: number;
  /** Curtidas atribuídas a este espectador (apenas contagem). */
  likes: number;
}

export type RankingScope = 'round' | 'session';

/**
 * Acumula a participação GRATUITA por espectador, separada por ORIGEM
 * (REAL × SIMULATED) e por ESCOPO (rodada × sessão de transmissão).
 * Presentes não entram em nenhum ranking (nada é vinculado a valor
 * monetário). Nada é inventado: sem eventos, os rankings ficam vazios.
 */
export class SupporterTracker {
  private data: Record<LiveOrigin, Record<RankingScope, Map<string, SupporterEntry>>> = {
    REAL: { round: new Map(), session: new Map() },
    SIMULATED: { round: new Map(), session: new Map() },
  };
  /** Origem usada quando nenhuma é informada (modo atual). */
  activeOrigin: LiveOrigin = 'SIMULATED';

  private touch(origin: LiveOrigin, user: LiveUser): SupporterEntry[] {
    const out: SupporterEntry[] = [];
    for (const scope of ['round', 'session'] as const) {
      const map = this.data[origin][scope];
      let e = map.get(user.userId);
      if (!e) {
        e = { id: user.userId, name: user.displayName, avatarUrl: user.avatarUrl, commands: 0, likes: 0 };
        map.set(user.userId, e);
      }
      e.name = user.displayName;
      if (user.avatarUrl) e.avatarUrl = user.avatarUrl;
      out.push(e);
    }
    return out;
  }

  /** Comando gratuito aceito (!maçã / !bomba). */
  recordCommand(origin: LiveOrigin, user: LiveUser): void {
    for (const e of this.touch(origin, user)) e.commands++;
  }

  recordLike(origin: LiveOrigin, user: LiveUser, count: number): void {
    for (const e of this.touch(origin, user)) e.likes += Math.max(0, count);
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

  /** Quem mais participou com comandos do chat. */
  topParticipants(limit = 5, scope: RankingScope = 'round', origin: LiveOrigin = this.activeOrigin): SupporterEntry[] {
    return this.entries(scope, origin)
      .filter((e) => e.commands > 0)
      .sort((a, b) => b.commands - a.commands || a.name.localeCompare(b.name))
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
}
