import { findGiftReward, GIFT_PACING, GIFT_REWARDS, type GiftReward } from './giftRewards';
import type { NormalizedLiveEvent } from './liveProtocol';

type GiftEvent = Extract<NormalizedLiveEvent, { type: 'gift' }>;

export type GiftDecision =
  | { result: 'applied'; reward: GiftReward; units: number; items: number }
  | { result: 'ignored'; reason: 'duplicate' | 'historical' | 'stale-streak' | 'unknown' };

export interface GiftProcessorOptions {
  dedupeTtlMs: number;
  historicalToleranceMs: number;
  streakTtlMs: number;
}

const DEFAULTS: GiftProcessorOptions = { dedupeTtlMs: 10 * 60_000, historicalToleranceMs: 5_000, streakTtlMs: 5 * 60_000 };

/**
 * Converte presentes em itens conforme `giftRewards.ts`, de forma IDEMPOTENTE:
 * - o mesmo `eventId` nunca é processado duas vezes;
 * - combos: o TikFinity reenvia o ACUMULADO (`repeatCount`); só a diferença
 *   desde a última atualização vira itens, e o fim do combo não duplica;
 * - eventos anteriores ao início da conexão são ignorados;
 * - presente não configurado: registrado, sem efeito.
 * Não decide SE presentes valem (isso é a chave do painel, no LiveController).
 */
export class GiftRewardProcessor {
  private readonly opts: GiftProcessorOptions;
  private seen = new Map<string, number>();
  private streaks = new Map<string, { count: number; at: number; done: boolean }>();
  private sessionStart = 0;

  constructor(
    private readonly rewards: readonly GiftReward[] = GIFT_REWARDS,
    options: Partial<GiftProcessorOptions> = {},
  ) {
    this.opts = { ...DEFAULTS, ...options };
  }

  startSession(at: number): void {
    this.sessionStart = at;
  }

  private gc(now: number) {
    if (this.seen.size > 5000) for (const [id, t] of this.seen) if (now - t > this.opts.dedupeTtlMs) this.seen.delete(id);
    if (this.streaks.size > 2000) for (const [k, s] of this.streaks) if (now - s.at > this.opts.streakTtlMs) this.streaks.delete(k);
  }

  process(ev: GiftEvent, now = Date.now()): GiftDecision {
    this.gc(now);
    if (this.seen.has(ev.eventId)) return { result: 'ignored', reason: 'duplicate' };
    this.seen.set(ev.eventId, now);
    if (this.sessionStart > 0 && ev.at < this.sessionStart - this.opts.historicalToleranceMs) {
      return { result: 'ignored', reason: 'historical' };
    }
    let units: number;
    if (ev.streakable) {
      const key = `${ev.user.userId}|${ev.giftId}|${ev.groupId ?? ''}`;
      const prev = this.streaks.get(key);
      const expired = !prev || now - prev.at > this.opts.streakTtlMs;
      if (prev && !expired && prev.done && ev.repeatCount <= prev.count) return { result: 'ignored', reason: 'duplicate' };
      const fresh = expired || prev!.done;
      const released = fresh ? 0 : prev!.count;
      if (!fresh && ev.repeatCount < released) return { result: 'ignored', reason: 'stale-streak' };
      units = ev.repeatCount - released;
      this.streaks.set(key, { count: ev.repeatCount, at: now, done: ev.repeatEnd });
      if (units <= 0) return { result: 'ignored', reason: 'duplicate' };
    } else {
      units = ev.repeatCount;
    }
    const reward = findGiftReward(ev.giftId, ev.giftName, this.rewards);
    if (!reward) return { result: 'ignored', reason: 'unknown' };
    return { result: 'applied', reward, units, items: units * reward.quantity };
  }
}

/** Estado do tabuleiro que a fila consulta antes de liberar itens. */
export interface BoardLoad {
  apples: number;
  bombs: number;
}

/**
 * Fila de inserção dos itens de presentes: libera poucos itens por vez e só
 * quando o tabuleiro não está cheio, para o jogo não travar com 300 maçãs ou
 * 90 bombas de uma vez. Avança pelo relógio do loop do jogo (`tick`).
 */
export class RewardQueue {
  private pending: Array<{ kind: 'apple' | 'bomb'; count: number; source: string }> = [];
  private lastStep = -Infinity;
  dropped = 0;

  constructor(readonly pacing = GIFT_PACING) {}

  get size(): number {
    return this.pending.reduce((n, p) => n + p.count, 0);
  }

  /** Quantos itens de cada tipo aguardam. */
  get counts(): { apples: number; bombs: number } {
    let apples = 0;
    let bombs = 0;
    for (const p of this.pending) if (p.kind === 'apple') apples += p.count; else bombs += p.count;
    return { apples, bombs };
  }

  push(kind: 'apple' | 'bomb', count: number, source: string): number {
    const room = Math.max(0, this.pacing.maxPending - this.size);
    const n = Math.min(Math.max(0, Math.floor(count)), room);
    this.dropped += Math.max(0, Math.floor(count)) - n;
    if (n > 0) this.pending.push({ kind, count: n, source });
    return n;
  }

  clear(): void {
    this.pending = [];
  }

  /**
   * Libera até `itemsPerStep` itens, respeitando o limite por tipo no
   * tabuleiro. Itens de um tipo bloqueado não seguram o outro tipo.
   */
  tick(now: number, board: BoardLoad, dispatch: (kind: 'apple' | 'bomb', count: number, source: string) => void): number {
    if (this.pending.length === 0 || now - this.lastStep < this.pacing.stepMs) return 0;
    this.lastStep = now;
    let budget = this.pacing.itemsPerStep;
    const room = {
      apple: Math.max(0, this.pacing.maxApplesOnBoard - board.apples),
      bomb: Math.max(0, this.pacing.maxBombsOnBoard - board.bombs),
    };
    let released = 0;
    for (const p of this.pending) {
      if (budget === 0) break;
      const n = Math.min(p.count, budget, room[p.kind]);
      if (n <= 0) continue;
      dispatch(p.kind, n, p.source);
      p.count -= n;
      budget -= n;
      room[p.kind] -= n;
      released += n;
    }
    this.pending = this.pending.filter((p) => p.count > 0);
    return released;
  }
}
