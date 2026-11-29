import type { EndReason } from '../engine/types';
import type { LiveOrigin } from './liveProtocol';
import type { SupporterEntry, SupporterTracker } from './supporters';

/** Resumo da rodada vindo do motor (evento gameOver). */
export interface RoundSummary {
  round: number;
  reason: EndReason;
  timeMs: number;
  apples: number;
  bombs: number;
  score: number;
  length: number;
  specials: number;
}

/** Dados do painel de resultados (prontos para a interface). */
export interface RoundResults extends RoundSummary {
  title: string;
  victory: boolean;
  topSupporter: SupporterEntry | null;
  topSupporters: SupporterEntry[];
  topLikes: SupporterEntry[];
  /** Origem dos rankings exibidos (REAL na LIVE; SIMULATED em testes). */
  origin: LiveOrigin;
}

export function buildRoundResults(summary: RoundSummary, tracker: SupporterTracker, limit = 5): RoundResults {
  const victory = summary.reason === 'victory';
  return {
    ...summary,
    title: victory ? 'ROUND COMPLETE' : 'ROUND OVER',
    victory,
    topSupporter: tracker.topSupporter(),
    topSupporters: tracker.topSupporters(limit),
    topLikes: tracker.topLikes(limit),
    origin: tracker.activeOrigin,
  };
}
