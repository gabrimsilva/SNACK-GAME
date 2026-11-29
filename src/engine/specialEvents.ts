import type { Grid } from './grid';
import type { Rng } from './rng';
import { freeCells, placeApple, placeBomb, reachability, shuffleInPlace } from './spawner';
import type { Cell, GameConfig, GameState, ItemKind, SpecialItem, SpecialKind } from './types';

export interface SpecialEventSnapshot {
  /** Tempo de jogo ativo acumulado (ms), entre rodadas. */
  activeMs: number;
  /** Momento (em tempo ativo) do próximo evento. */
  nextAtMs: number;
  /** Tipo do próximo evento da alternância. */
  nextKind: SpecialKind;
  /** Eventos disparados aguardando espaço ou a saída do item ativo. */
  pending: SpecialKind[];
}

const OTHER: Record<SpecialKind, SpecialKind> = { GOLDEN_APPLE: 'SPECIAL_BOMB', SPECIAL_BOMB: 'GOLDEN_APPLE' };

/**
 * SpecialEventEngine — eventos especiais temporizados.
 *
 * - Cronômetro PRÓPRIO, independente da rodada: só avança quando o motor
 *   chama `advance()` (estado PLAYING, sem pausa). Não reinicia entre rodadas.
 * - Alternância GOLDEN_APPLE → SPECIAL_BOMB → … a cada `specialIntervalMs`.
 * - No máximo um item especial ativo; os demais eventos ficam numa fila
 *   (`pending`) e entram assim que houver espaço / o item ativo sair.
 * - Não usa timers do navegador: nada pode duplicar.
 */
export class SpecialEventEngine {
  activeMs = 0;
  nextAtMs: number;
  nextKind: SpecialKind;
  readonly pending: SpecialKind[] = [];

  constructor(private readonly cfg: GameConfig) {
    this.nextAtMs = Math.max(1, cfg.specialIntervalMs);
    this.nextKind = cfg.specialFirstKind;
  }

  snapshot(): SpecialEventSnapshot {
    return { activeMs: this.activeMs, nextAtMs: this.nextAtMs, nextKind: this.nextKind, pending: [...this.pending] };
  }

  private kindEnabled(kind: SpecialKind): boolean {
    return kind === 'GOLDEN_APPLE' ? this.cfg.goldenAppleEnabled : this.cfg.specialBombEnabled;
  }

  /** Avança o tempo de jogo ativo; retorna os eventos disparados agora. */
  advance(ms: number): SpecialKind[] {
    if (!this.cfg.specialEventsEnabled || ms <= 0) return [];
    this.activeMs += ms;
    const fired: SpecialKind[] = [];
    const interval = Math.max(1, this.cfg.specialIntervalMs);
    while (this.activeMs >= this.nextAtMs) {
      const kind = this.nextKind;
      // A alternância é preservada mesmo que um dos tipos esteja desativado.
      this.nextKind = OTHER[kind];
      this.nextAtMs += interval;
      if (this.kindEnabled(kind)) {
        this.pending.push(kind);
        fired.push(kind);
      }
    }
    return fired;
  }

  /** Controle de teste: dispara um evento agora (à frente da fila). */
  triggerNow(kind: SpecialKind): void {
    this.pending.unshift(kind);
  }

  /** Devolve um evento não consumido à frente da fila (entre rodadas). */
  requeueFront(kind: SpecialKind): void {
    this.pending.unshift(kind);
  }

  /** Coloca o próximo evento pendente no tabuleiro, se possível. */
  trySpawn(state: GameState, grid: Grid, rng: Rng, hint?: () => Cell[]): SpecialItem | null {
    if (state.special || this.pending.length === 0) return null;
    const cell = pickSpecialCell(state, grid, rng, this.cfg.specialSafeRadius, hint);
    if (cell === null) return null; // sem espaço: continua pendente
    const kind = this.pending.shift()!;
    state.special = { cell, kind, spawnedTick: state.tick };
    return state.special;
  }
}

/** Célula livre e acessível, longe da cabeça; sem sobreposição com nada. */
function pickSpecialCell(
  state: GameState,
  grid: Grid,
  rng: Rng,
  safeRadius: number,
  hint?: () => Cell[],
): Cell | null {
  const head = state.snake[0];
  const { freeReachable } = reachability(state, grid);
  const reach = new Uint8Array(grid.size);
  for (const c of freeReachable) reach[c] = 1;
  // Preferência: à frente no trajeto (alcançável em breve), longe da cabeça.
  const ahead = hint ? hint().filter((c) => reach[c] === 1 && grid.manhattan(c, head) > safeRadius) : [];
  if (ahead.length > 0) return rng.pick(ahead);
  const good = freeReachable.filter((c) => grid.manhattan(c, head) > safeRadius);
  if (good.length > 0) return rng.pick(good);
  if (freeReachable.length > 0) return rng.pick(freeReachable);
  const free = freeCells(state, grid);
  return free.length > 0 ? rng.pick(free) : null;
}

export interface SpecialEffectResult {
  spawnedKind: ItemKind;
  placed: number;
  queued: number;
}

/**
 * Efeito do consumo de um item especial:
 * - GOLDEN_APPLE: gera `goldenAppleSpawnCount` maçãs vermelhas (origem SPECIAL_EVENT);
 * - SPECIAL_BOMB: gera `specialBombSpawnCount` bombas (origem SPECIAL_EVENT).
 * O que não couber vai para `specialQueue`.
 */
export function applySpecialEffect(
  state: GameState,
  grid: Grid,
  rng: Rng,
  cfg: GameConfig,
  kind: SpecialKind,
): SpecialEffectResult {
  const spawnedKind: ItemKind = kind === 'GOLDEN_APPLE' ? 'apple' : 'bomb';
  const count = Math.max(0, kind === 'GOLDEN_APPLE' ? cfg.goldenAppleSpawnCount : cfg.specialBombSpawnCount);
  for (let i = 0; i < count; i++) state.specialQueue.push(spawnedKind);
  const before = state.specialQueue.length;
  drainSpecialQueue(state, grid, rng, cfg);
  const placed = Math.min(count, before - state.specialQueue.length);
  return { spawnedKind, placed, queued: count - placed };
}

/** Posiciona itens SPECIAL_EVENT pendentes (FIFO) nas células livres. */
export function drainSpecialQueue(state: GameState, grid: Grid, rng: Rng, cfg: GameConfig): number {
  if (state.specialQueue.length === 0) return 0;
  const free = shuffleInPlace(freeCells(state, grid), rng);
  const head = state.snake[0];
  const used = new Uint8Array(grid.size);
  let placed = 0;
  const remaining: ItemKind[] = [];
  for (const kind of state.specialQueue) {
    let cell: Cell | undefined;
    for (const c of free) {
      if (used[c]) continue;
      if (kind === 'bomb' && grid.manhattan(c, head) <= cfg.bombSafeRadius) continue;
      cell = c;
      break;
    }
    if (cell === undefined) {
      remaining.push(kind);
      continue;
    }
    used[cell] = 1;
    if (kind === 'apple') placeApple(state, cell, 'special');
    else placeBomb(state, cell, cfg.bombLifetimeTicks, 'special');
    placed++;
  }
  state.specialQueue = remaining;
  return placed;
}
