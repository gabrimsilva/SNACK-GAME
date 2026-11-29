import type { GameCommand } from '../engine/types';
import type { GiftMapping, NormalizedLiveEvent } from './liveProtocol';

type GiftEvent = Extract<NormalizedLiveEvent, { type: 'gift' }>;

export type GiftDecision =
  | {
      result: 'applied';
      command: GameCommand;
      mapping: GiftMapping;
      /** Unidades novas deste evento (delta do combo). */
      units: number;
      /** Itens gerados (units × quantidade configurada). */
      items: number;
      /** Valor informado pelo provedor para as unidades novas. */
      value: number;
    }
  | { result: 'pending'; reason: 'streak-update'; units: number; mapping?: GiftMapping }
  | { result: 'ignored'; reason: 'duplicate' | 'historical' | 'stale-streak' | 'unmapped' | 'inactive' };

export interface GiftProcessorOptions {
  /** Por quanto tempo um eventId é lembrado (idempotência). */
  dedupeTtlMs: number;
  /** Eventos anteriores ao início da sessão (− tolerância) são históricos. */
  historicalToleranceMs: number;
  /** Combos sem atualização por este tempo são esquecidos. */
  streakTtlMs: number;
  /**
   * Quando gerar os itens de um presente com combo:
   * - 'incremental': a cada atualização, só o delta (reação imediata);
   * - 'onEnd': apenas no fim do combo (o total de uma vez).
   */
  streakMode: 'incremental' | 'onEnd';
}

export const DEFAULT_GIFT_PROCESSOR: GiftProcessorOptions = {
  dedupeTtlMs: 10 * 60_000,
  historicalToleranceMs: 5_000,
  streakTtlMs: 5 * 60_000,
  streakMode: 'incremental',
};

/**
 * GiftEventProcessor — converte presentes em comandos do jogo, de forma
 * IDEMPOTENTE:
 * - o mesmo `eventId` nunca é processado duas vezes;
 * - combos (streaks): o provedor reenvia o acumulado (`repeatCount`); só o
 *   delta desde a última atualização vira itens; o fim do combo não duplica;
 * - reconexão: o estado dos combos e dos ids sobrevive — nada é reprocessado;
 * - eventos anteriores ao início da sessão (histórico da conexão inicial)
 *   são ignorados;
 * - presentes sem mapeamento ATIVO e vinculado a um id real são registrados,
 *   mas não executam ação.
 */
export class GiftEventProcessor {
  private readonly opts: GiftProcessorOptions;
  private seen = new Map<string, number>();
  private streaks = new Map<string, { count: number; at: number; done: boolean }>();
  private sessionStart = 0;

  constructor(
    private readonly getMappings: () => readonly GiftMapping[],
    options: Partial<GiftProcessorOptions> = {},
  ) {
    this.opts = { ...DEFAULT_GIFT_PROCESSOR, ...options };
  }

  /** Início da sessão (conexão): eventos mais antigos são históricos. */
  startSession(at: number): void {
    this.sessionStart = at;
  }

  private mappingFor(giftId: string): GiftMapping | undefined {
    return this.getMappings().find((m) => m.giftId !== undefined && m.giftId === giftId);
  }

  private gc(now: number): void {
    if (this.seen.size > 5000) {
      for (const [id, t] of this.seen) if (now - t > this.opts.dedupeTtlMs) this.seen.delete(id);
    }
    if (this.streaks.size > 2000) {
      for (const [k, s] of this.streaks) if (now - s.at > this.opts.streakTtlMs) this.streaks.delete(k);
    }
  }

  process(ev: GiftEvent, now = Date.now()): GiftDecision {
    this.gc(now);
    if (this.seen.has(ev.eventId)) return { result: 'ignored', reason: 'duplicate' };
    this.seen.set(ev.eventId, now);
    if (this.sessionStart > 0 && ev.at < this.sessionStart - this.opts.historicalToleranceMs) {
      return { result: 'ignored', reason: 'historical' };
    }

    // Unidades novas (delta do combo).
    let units: number;
    if (ev.streakable) {
      const key = `${ev.user.userId}|${ev.giftId}|${ev.groupId ?? ''}`;
      const prev = this.streaks.get(key);
      const expired = !prev || now - prev.at > this.opts.streakTtlMs;
      // Repetição do encerramento de um combo já concluído.
      if (prev && !expired && prev.done && ev.repeatCount <= prev.count) {
        return { result: 'ignored', reason: 'duplicate' };
      }
      const fresh = expired || prev!.done;
      const released = fresh ? 0 : prev!.count; // unidades já transformadas em itens
      if (!fresh && ev.repeatCount < released) return { result: 'ignored', reason: 'stale-streak' };
      if (this.opts.streakMode === 'onEnd' && !ev.repeatEnd) {
        // Combo em andamento: aguarda o fim para liberar tudo de uma vez.
        this.streaks.set(key, { count: released, at: now, done: false });
        return { result: 'pending', reason: 'streak-update', units: 0, mapping: this.mappingFor(ev.giftId) };
      }
      units = ev.repeatCount - released;
      this.streaks.set(key, { count: ev.repeatCount, at: now, done: ev.repeatEnd });
      if (units <= 0) return { result: 'ignored', reason: 'duplicate' };
    } else {
      units = ev.repeatCount;
    }

    const mapping = this.mappingFor(ev.giftId);
    if (!mapping) return { result: 'ignored', reason: 'unmapped' };
    if (!mapping.active) return { result: 'ignored', reason: 'inactive' };
    const items = units * mapping.quantity;
    const source = `gift:${ev.origin}:${ev.user.userId}`;
    const command: GameCommand =
      mapping.action === 'APPLE'
        ? { type: 'ADD_APPLES', count: items, source }
        : { type: 'ADD_BOMBS', count: items, source };
    const value = units * (ev.unitValue ?? mapping.unitValue ?? 0);
    return { result: 'applied', command, mapping, units, items, value };
  }
}
