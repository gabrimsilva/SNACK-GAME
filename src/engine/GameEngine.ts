import { EventBus } from './EventBus';
import { getGrid, type Grid } from './grid';
import { Rng } from './rng';
import { DEFAULT_APPLE_CURVE, DEFAULT_SPAWN_TIERS, ensureAccessibleApple, spawnNatural } from './naturalSpawner';
import { SpecialEventEngine, applySpecialEffect, drainSpecialQueue } from './specialEvents';
import { drainQueue, enqueueItems, freeCells, placeApple, removeApple } from './spawner';
import type {
  Cell,
  Direction,
  EndReason,
  FlowState,
  GameCommand,
  GameConfig,
  GameEvent,
  GameState,
  GameStats,
  SnakeBrain,
  WorldView,
} from './types';

export const DEFAULT_CONFIG: GameConfig = {
  width: 20,
  height: 20,
  initialLength: 3,
  ticksPerSecond: 12,
  minApples: 1,
  bombLifetimeTicks: 250,
  bombSafeRadius: 2,
  fairBombs: true,
  stallLimitTicks: 0, // 0 => calculado como 4x o número de células
  seed: 1,
  // fluxo da partida
  endHoldMs: 2500,
  resultsMs: 8000,
  restartingMs: 400,
  readyMs: 1400,
  countdownStepMs: 800,
  countdownFrom: 3,
  goMs: 600,
  showResultsOnDefeat: true,
  // distribuição natural
  naturalSpawn: true,
  spawnTiers: DEFAULT_SPAWN_TIERS,
  naturalAppleRefillPerTick: 2,
  naturalAppleCurve: DEFAULT_APPLE_CURVE,
  naturalRestoreIntervalTicks: 4,
  scarceAppleThreshold: 8,
  scarceSpawnMaxDistance: 6,
  spawnOnFuturePath: true,
  naturalBombIntervalTicks: 15,
  naturalBombTtlMin: 120,
  naturalBombTtlMax: 300,
  naturalBombSafeRadius: 3,
  appleClusterChance: 0.3,
  appleClusterRadius: 2,
  // fase final
  endgameAppleLimitEnabled: true,
  endgameThreshold: 0.7,
  endgameMaxNaturalApples: 1,
  endgameRefillDelayTicks: 0,
  endgameRestoreOnShrink: true,
  endgameSpawnMaxDistance: 6,
  // tamanho e pontuação
  growthPerApple: 1,
  bombShrink: 3,
  minLength: 3,
  scorePerApple: 125,
  bombPenalty: 125,
  // eventos especiais
  specialEventsEnabled: true,
  specialIntervalMs: 240_000,
  goldenAppleEnabled: true,
  specialBombEnabled: true,
  specialFirstKind: 'GOLDEN_APPLE',
  goldenAppleSpawnCount: 5,
  goldenAppleGrowth: 1,
  goldenAppleScore: 250,
  specialBombSpawnCount: 6,
  specialBombDirectShrink: 0,
  specialBombScore: 0,
  specialKeepPendingBetweenRounds: true,
  specialCarryQueuedItems: false,
  specialSafeRadius: 2,
};

export const MIN_TPS = 1;
export const MAX_TPS = 120;
const MAX_STEPS_PER_UPDATE = 60;

export interface StepResult {
  moved: boolean;
  ate: boolean;
  ended: EndReason | null;
}

/**
 * Motor do jogo: puro TypeScript, sem dependência de UI.
 *
 * - `dispatch(cmd)`: única porta de entrada para eventos externos.
 * - `update(dtMs)`: avança o tempo real e conduz a MÁQUINA DE ESTADOS:
 *     READY → COUNTDOWN → PLAYING → VICTORY | DEFEAT → RESULTS → RESTARTING → READY …
 *   Sem timers do navegador: um único relógio (dt) para tudo, logo não há
 *   temporizadores duplicados. Contadores acumulados sobrevivem às rodadas.
 * - `step()`: executa exatamente um passo da simulação (útil em testes; não
 *   depende do estado de fluxo).
 */
export class GameEngine {
  readonly events = new EventBus<GameEvent>();
  readonly grid: Grid;
  readonly specials: SpecialEventEngine;
  private readonly config: GameConfig;
  private state!: GameState;
  private rng: Rng;
  private accumulator = 0;
  private lastCountdown = -1;
  private stats: GameStats = {
    wins: 0,
    losses: 0,
    applesTotal: 0,
    rounds: 0,
    bestLength: 0,
    bombsEaten: 0,
    bestScore: 0,
    specialsConsumed: 0,
  };

  constructor(
    config: Partial<GameConfig> = {},
    private readonly brain: SnakeBrain,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.config.spawnTiers = [...this.config.spawnTiers].sort((a, b) => a.upTo - b.upTo);
    this.config.naturalAppleCurve = [...this.config.naturalAppleCurve].sort((a, b) => a.occupancy - b.occupancy);
    if (this.config.width < 2 || this.config.height < 2) {
      throw new Error('O tabuleiro precisa ter pelo menos 2x2 células.');
    }
    this.grid = getGrid(this.config.width, this.config.height);
    this.rng = new Rng(this.config.seed);
    this.specials = new SpecialEventEngine(this.config);
    this.startRound('READY');
  }

  getState(): Readonly<GameState> {
    return this.state;
  }

  getConfig(): Readonly<GameConfig> {
    return this.config;
  }

  /** Progresso (0..1) até o próximo passo — usado para interpolação visual. */
  getAlpha(): number {
    if (this.state.phase !== 'running' || this.state.paused || this.state.flow !== 'PLAYING') return 1;
    return Math.min(1, this.accumulator / this.stepInterval());
  }

  get stallLimit(): number {
    return this.config.stallLimitTicks > 0 ? this.config.stallLimitTicks : this.grid.size * 4;
  }

  /** Valor exibido na contagem regressiva (3, 2, 1, 0 = GO!) ou null. */
  countdownValue(): number | null {
    if (this.state.flow !== 'COUNTDOWN') return null;
    const step = Math.max(1, this.config.countdownStepMs);
    const idx = Math.floor(this.state.flowTimeMs / step);
    return idx < this.config.countdownFrom ? this.config.countdownFrom - idx : 0;
  }

  /** Tempo restante (ms) no estado de fluxo atual. */
  flowRemainingMs(): number {
    return Math.max(0, this.flowDuration(this.state.flow) - this.state.flowTimeMs);
  }

  // ------------------------------------------------------------------ comandos

  dispatch(cmd: GameCommand): void {
    switch (cmd.type) {
      case 'ADD_APPLES':
        this.addItems('apple', cmd.count, cmd.source);
        break;
      case 'ADD_BOMBS':
        this.addItems('bomb', cmd.count, cmd.source);
        break;
      case 'SET_SPEED':
        this.config.ticksPerSecond = clamp(cmd.ticksPerSecond, MIN_TPS, MAX_TPS);
        break;
      case 'PAUSE':
        this.state.paused = true;
        break;
      case 'RESUME':
        this.state.paused = false;
        break;
      case 'TOGGLE_PAUSE':
        this.state.paused = !this.state.paused;
        break;
      case 'RESTART':
        this.enterFlow('RESTARTING');
        break;
      case 'SKIP_RESULTS':
        if (this.state.flow === 'VICTORY' || this.state.flow === 'DEFEAT' || this.state.flow === 'RESULTS') {
          this.enterFlow('RESTARTING');
        }
        break;
      case 'SPAWN_SPECIAL':
        this.specials.triggerNow(cmd.kind);
        this.events.emit({ type: 'specialQueued', kind: cmd.kind, pending: this.specials.pending.length });
        if (this.state.phase === 'running') this.trySpawnSpecial();
        break;
    }
  }

  private addItems(kind: 'apple' | 'bomb', count: number, source?: string): void {
    if (this.state.phase !== 'running') {
      // Durante a tela de fim de jogo os itens aguardam a próxima partida.
      enqueueItems(this.state, kind, count);
      this.events.emit({ type: 'itemsAdded', kind, placed: 0, queued: count, source });
      return;
    }
    const before = kind === 'apple' ? this.state.apples.size : this.state.bombs.size;
    enqueueItems(this.state, kind, count);
    this.drain();
    const after = kind === 'apple' ? this.state.apples.size : this.state.bombs.size;
    const placed = Math.max(0, after - before);
    this.events.emit({ type: 'itemsAdded', kind, placed, queued: count - placed, source });
  }

  // ------------------------------------------------------- máquina de estados

  private flowDuration(flow: FlowState): number {
    const c = this.config;
    switch (flow) {
      case 'READY':
        return c.readyMs;
      case 'COUNTDOWN':
        return Math.max(0, c.countdownFrom) * c.countdownStepMs + c.goMs;
      case 'VICTORY':
      case 'DEFEAT':
        return c.endHoldMs;
      case 'RESULTS':
        return c.resultsMs;
      case 'RESTARTING':
        return c.restartingMs;
      case 'PLAYING':
        return Infinity;
    }
  }

  private nextFlow(flow: FlowState): FlowState {
    switch (flow) {
      case 'READY':
        return 'COUNTDOWN';
      case 'COUNTDOWN':
        return 'PLAYING';
      case 'VICTORY':
        return 'RESULTS';
      case 'DEFEAT':
        return this.config.showResultsOnDefeat ? 'RESULTS' : 'RESTARTING';
      case 'RESULTS':
        return 'RESTARTING';
      case 'RESTARTING':
        return 'READY';
      case 'PLAYING':
        return 'PLAYING';
    }
  }

  private enterFlow(to: FlowState): void {
    const from = this.state.flow;
    if (to === 'RESTARTING') this.startRound('RESTARTING');
    this.state.flow = to;
    this.state.flowTimeMs = 0;
    this.lastCountdown = -1;
    this.events.emit({ type: 'flowChanged', from, to });
    if (to === 'COUNTDOWN') this.emitCountdown();
    if (to === 'PLAYING') this.accumulator = 0;
  }

  private emitCountdown(): void {
    const v = this.countdownValue();
    if (v === null || v === this.lastCountdown) return;
    this.lastCountdown = v;
    this.events.emit({ type: 'countdownTick', value: v });
  }

  // --------------------------------------------------------------------- tempo

  private stepInterval(): number {
    return 1000 / this.config.ticksPerSecond;
  }

  update(dtMs: number): void {
    if (this.state.paused) return; // pausa administrativa congela tudo
    let remaining = Math.max(0, Math.min(dtMs, 1000));
    for (let guard = 0; guard < 16 && remaining > 0; guard++) {
      const s = this.state;
      if (s.flow === 'PLAYING') {
        this.play(remaining);
        remaining = 0;
        break;
      }
      const need = this.flowDuration(s.flow) - s.flowTimeMs;
      if (remaining < need) {
        s.flowTimeMs += remaining;
        remaining = 0;
        this.emitCountdown();
      } else {
        s.flowTimeMs += Math.max(0, need);
        remaining -= Math.max(0, need);
        this.emitCountdown();
        this.enterFlow(this.nextFlow(s.flow));
      }
    }
  }

  /** Tempo de jogo ativo: cronômetro da rodada, eventos especiais e passos. */
  private play(dt: number): void {
    const s = this.state;
    s.roundTimeMs += dt;
    for (const kind of this.specials.advance(dt)) {
      this.events.emit({ type: 'specialQueued', kind, pending: this.specials.pending.length });
    }
    this.trySpawnSpecial();

    this.accumulator += dt;
    const interval = this.stepInterval();
    let steps = 0;
    while (this.accumulator >= interval && steps < MAX_STEPS_PER_UPDATE) {
      this.accumulator -= interval;
      steps++;
      this.step();
      if (this.state.phase !== 'running') {
        this.accumulator = 0;
        break;
      }
    }
    if (steps >= MAX_STEPS_PER_UPDATE) this.accumulator = 0;
  }

  private trySpawnSpecial(): void {
    const hint = this.brain.preferredSpawnCells
      ? () => this.brain.preferredSpawnCells!(this.worldView(), 8, 30)
      : undefined;
    const item = this.specials.trySpawn(this.state, this.grid, this.rng, hint);
    if (item) this.events.emit({ type: 'specialSpawned', kind: item.kind, cell: item.cell });
  }

  // -------------------------------------------------------------------- rodada

  /** Limpa o tabuleiro, cria uma cobra pequena e distribui os itens. */
  startRound(flow: FlowState = 'READY'): void {
    const { width, initialLength } = this.config;
    const prev = this.state;
    const pendingQueue = prev ? prev.queue : [];
    const carried = prev && this.config.specialCarryQueuedItems ? prev.specialQueue : [];
    // Item especial não consumido: volta como evento pendente (sem duplicar).
    if (prev?.special && this.config.specialKeepPendingBetweenRounds) this.specials.requeueFront(prev.special.kind);
    const snake = this.initialSnake(Math.max(1, Math.min(initialLength, width)));

    this.stats.rounds++;
    this.state = {
      config: this.config,
      flow,
      flowTimeMs: 0,
      phase: 'running',
      paused: prev?.paused ?? false,
      endReason: null,
      snake,
      prevHead: snake[0],
      removedTail: null,
      retracted: [],
      pendingGrowth: 0,
      roundScore: 0,
      roundBombs: 0,
      apples: new Set(),
      appleOrigin: new Map(),
      bombs: new Map(),
      queue: pendingQueue,
      specialQueue: carried,
      special: null,
      endgameActive: false,
      naturalShortageTicks: 0,
      lastNaturalTarget: -1,
      naturalRestoring: false,
      roundSpecials: 0,
      tick: 0,
      ticksSinceApple: 0,
      roundApples: 0,
      roundTimeMs: 0,
      stats: this.stats,
      lastDecision: null,
    };
    this.accumulator = 0;
    this.brain.reset?.();
    // Presentes pendentes têm prioridade; depois a distribuição natural inicial.
    this.drain();
    drainSpecialQueue(this.state, this.grid, this.rng, this.config);
    spawnNatural(this.state, this.grid, this.rng, this.config, true);
    this.ensureMinApples();
    ensureAccessibleApple(this.state, this.grid, this.rng);
    this.events.emit({ type: 'roundStarted', round: this.stats.rounds });
  }

  /** Cobra inicial horizontal no canto superior esquerdo, olhando para a direita. */
  private initialSnake(length: number): Cell[] {
    const out: Cell[] = [];
    for (let x = length - 1; x >= 0; x--) out.push(this.grid.idx(x, 0));
    return out;
  }

  /** Piso de segurança: mantém `minApples` maçãs (naturais) se houver espaço. */
  private ensureMinApples(): void {
    const missing = this.config.minApples - this.state.apples.size;
    if (missing <= 0) return;
    const free = freeCells(this.state, this.grid);
    for (let i = 0; i < missing && free.length > 0; i++) {
      const k = this.rng.int(free.length);
      placeApple(this.state, free[k], 'natural');
      free.splice(k, 1);
    }
  }

  /** Reposição a cada passo: presentes → eventos → natural → piso → maçã acessível. */
  private replenish(): void {
    this.drain();
    drainSpecialQueue(this.state, this.grid, this.rng, this.config);
    spawnNatural(this.state, this.grid, this.rng, this.config, false, this.spawnHint, this.futureHint);
    this.ensureMinApples();
    ensureAccessibleApple(this.state, this.grid, this.rng);
  }

  /** Preferência de posição para maçãs escassas (fornecida pelo cérebro, se houver). */
  private readonly spawnHint = (): Cell[] =>
    this.brain.preferredSpawnCells ? this.brain.preferredSpawnCells(this.worldView()) : [];

  /** Todo o trajeto futuro conhecido pelo cérebro (para a distribuição normal). */
  private readonly futureHint = (): Cell[] =>
    this.config.spawnOnFuturePath && this.brain.preferredSpawnCells
      ? this.brain.preferredSpawnCells(this.worldView(), 2, Infinity)
      : [];

  private drain(): void {
    drainQueue(
      this.state,
      this.grid,
      this.rng,
      this.config.bombLifetimeTicks,
      this.config.bombSafeRadius,
      this.config.fairBombs,
    );
  }

  worldView(): WorldView {
    const specials = new Map<Cell, number>();
    const sp = this.state.special;
    if (sp) {
      specials.set(
        sp.cell,
        sp.kind === 'GOLDEN_APPLE' ? this.config.goldenAppleGrowth : -this.config.specialBombDirectShrink,
      );
    }
    return {
      width: this.config.width,
      height: this.config.height,
      snake: this.state.snake,
      apples: this.state.apples,
      bombs: new Set(this.state.bombs.keys()),
      pendingGrowth: this.state.pendingGrowth,
      rules: {
        growthPerApple: this.config.growthPerApple,
        bombShrink: this.config.bombShrink,
        minLength: this.config.minLength,
      },
      specials,
    };
  }

  /**
   * Um passo da simulação. Aceita uma direção explícita (testes);
   * sem ela, consulta o cérebro (IA).
   */
  step(forced?: Direction): StepResult {
    const s = this.state;
    if (s.phase !== 'running') return { moved: false, ate: false, ended: s.endReason };

    let dir = forced;
    if (!dir) {
      const decision = this.brain.decide(this.worldView());
      s.lastDecision = decision;
      dir = decision.direction;
    }

    s.tick++;
    const head = s.snake[0];
    const next = this.grid.move(head, dir);

    if (next === null) return this.end('wall');

    const ate = s.apples.has(next);
    const bomb = s.bombs.get(next);
    const special = s.special && s.special.cell === next ? s.special : null;
    if (ate) s.pendingGrowth += Math.max(0, this.config.growthPerApple);
    if (special?.kind === 'GOLDEN_APPLE') s.pendingGrowth += Math.max(0, this.config.goldenAppleGrowth);
    const growing = s.pendingGrowth > 0;
    const tail = s.snake[s.snake.length - 1];
    // Sem crescimento, a cauda sai antes de checar a colisão.
    const bodyHit = growing
      ? s.snake.includes(next)
      : s.snake.includes(next) && !(next === tail && s.snake.length > 1);
    if (bodyHit) return this.end('self');

    s.prevHead = head;
    s.snake.unshift(next);
    const popped: Cell[] = [];
    if (growing) s.pendingGrowth--;
    else popped.push(s.snake.pop()!);
    const minLen = Math.max(1, this.config.minLength);

    if (ate) {
      const origin = removeApple(s, next);
      const points = this.config.scorePerApple;
      s.roundApples++;
      s.roundScore += points;
      s.ticksSinceApple = 0;
      this.stats.applesTotal++;
      this.stats.bestLength = Math.max(this.stats.bestLength, s.snake.length + s.pendingGrowth);
      this.stats.bestScore = Math.max(this.stats.bestScore, s.roundScore);
      this.events.emit({ type: 'appleEaten', cell: next, length: s.snake.length, origin, points });
    } else if (!special || special.kind !== 'GOLDEN_APPLE') {
      s.ticksSinceApple++;
    }

    if (bomb) {
      // Bomba consumida: some do tabuleiro, encolhe a cauda e tira pontos.
      s.bombs.delete(next);
      let shrink = 0;
      while (shrink < this.config.bombShrink && s.snake.length > minLen) {
        popped.push(s.snake.pop()!);
        shrink++;
      }
      const points = -this.config.bombPenalty;
      s.roundScore += points;
      s.roundBombs++;
      this.stats.bombsEaten++;
      this.events.emit({ type: 'bombEaten', cell: next, length: s.snake.length, origin: bomb.origin, shrink, points });
    }

    if (special) {
      s.special = null;
      s.roundSpecials++;
      this.stats.specialsConsumed++;
      let points: number;
      if (special.kind === 'GOLDEN_APPLE') {
        points = this.config.goldenAppleScore;
        s.ticksSinceApple = 0;
      } else {
        points = this.config.specialBombScore;
        // Penalidade direta opcional (padrão: desativada).
        for (let k = 0; k < this.config.specialBombDirectShrink && s.snake.length > minLen; k++) {
          popped.push(s.snake.pop()!);
        }
      }
      s.roundScore += points;
      this.stats.bestScore = Math.max(this.stats.bestScore, s.roundScore);
      const effect = applySpecialEffect(s, this.grid, this.rng, this.config, special.kind);
      this.events.emit({ type: 'specialConsumed', kind: special.kind, cell: next, points, ...effect });
    }

    // popped[0] é a cauda antiga; a retração vai da nova cauda para fora.
    s.removedTail = popped.length > 0 ? popped[0] : null;
    s.retracted = popped.reverse();

    this.tickBombs();

    // Vitória: a cobra ocupa todas as células que não têm bomba.
    if (s.snake.length + s.bombs.size >= this.grid.size) {
      return { moved: true, ate, ended: this.end('victory').ended };
    }

    this.replenish();
    if (special) this.trySpawnSpecial(); // próximo evento da fila, se houver

    if (s.ticksSinceApple >= this.stallLimit) {
      return { moved: true, ate, ended: this.end('stalled').ended };
    }
    return { moved: true, ate, ended: null };
  }

  private tickBombs(): void {
    for (const [cell, bomb] of this.state.bombs) {
      if (!Number.isFinite(bomb.ttl)) continue;
      bomb.ttl--;
      if (bomb.ttl <= 0) {
        this.state.bombs.delete(cell);
        this.events.emit({ type: 'bombExpired', cell });
      }
    }
  }

  private end(reason: EndReason): StepResult {
    const s = this.state;
    s.phase = reason === 'victory' ? 'won' : 'lost';
    s.endReason = reason;
    s.prevHead = s.snake[0];
    s.removedTail = null;
    s.retracted = [];
    if (reason === 'victory') this.stats.wins++;
    else this.stats.losses++;
    this.stats.bestLength = Math.max(this.stats.bestLength, s.snake.length);
    this.events.emit({
      type: 'gameOver',
      phase: s.phase,
      reason,
      length: s.snake.length,
      timeMs: s.roundTimeMs,
      round: this.stats.rounds,
      apples: s.roundApples,
      bombs: s.roundBombs,
      score: s.roundScore,
      specials: s.roundSpecials,
    });
    // O tabuleiro permanece como está (preenchido) até RESTARTING.
    this.enterFlow(reason === 'victory' ? 'VICTORY' : 'DEFEAT');
    return { moved: false, ate: false, ended: reason };
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
