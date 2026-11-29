/**
 * Tipos centrais do motor. Nada aqui depende de DOM, React ou Canvas.
 * Células são representadas por índice linear: idx = y * width + x.
 */

export type Cell = number;

export type Direction = 'up' | 'down' | 'left' | 'right';

export type ItemKind = 'apple' | 'bomb';

/**
 * Origem de um item:
 * - natural: gerado pelo jogo;
 * - gift: recebido de um espectador;
 * - special: gerado por um evento especial (SPECIAL_EVENT).
 */
export type ItemOrigin = 'natural' | 'gift' | 'special';

/** Estados da partida (máquina de estados do fluxo). */
export type FlowState =
  | 'READY'
  | 'COUNTDOWN'
  | 'PLAYING'
  | 'VICTORY'
  | 'DEFEAT'
  | 'RESULTS'
  | 'RESTARTING';

/** Tipos de evento especial. */
export type SpecialKind = 'GOLDEN_APPLE' | 'SPECIAL_BOMB';

/** Ponto da curva de maçãs naturais: ocupação (0..1) → quantidade ideal. */
export interface AppleCurvePoint {
  occupancy: number;
  apples: number;
}

/** Item especial ativo no tabuleiro (no máximo um por vez). */
export interface SpecialItem {
  cell: Cell;
  kind: SpecialKind;
  spawnedTick: number;
}

/**
 * Faixa de geração natural por ocupação do tabuleiro.
 * `upTo` é o limite superior (fração 0..1) da faixa.
 */
export interface SpawnTier {
  upTo: number;
  apples: number;
  bombs: number;
}

export type Phase = 'running' | 'won' | 'lost';

/** Bombas não matam (v1.2): são consumidas e encolhem a cobrinha. */
export type EndReason = 'victory' | 'wall' | 'self' | 'stalled';

export type AIMode =
  /** Corredor seguro do ciclo com escolha livre (maçãs, curvas, exploração). */
  | 'corridor'
  /** Seguindo o ciclo estritamente (sem alternativa segura melhor). */
  | 'cycle'
  /** Modo livre: rota A* validada por simulação. */
  | 'astar'
  /** Modo livre: saindo de ciclo repetitivo / explorando região pouco visitada. */
  | 'explore'
  | 'tail'
  | 'survival'
  | 'none';

/** Regras de tamanho compartilhadas entre motor e simulação da IA. */
export interface SizeRules {
  /** Segmentos ganhos por maçã. */
  growthPerApple: number;
  /** Segmentos perdidos por bomba. */
  bombShrink: number;
  /** Comprimento mínimo da cobrinha. */
  minLength: number;
}

export interface GameConfig {
  width: number;
  height: number;
  /** Comprimento inicial da cobrinha. */
  initialLength: number;
  /** Passos por segundo. */
  ticksPerSecond: number;
  /** Quantidade mínima de maçãs mantidas automaticamente no tabuleiro. */
  minApples: number;
  /** Vida útil das bombas em passos (0 = permanente). */
  bombLifetimeTicks: number;
  /** Distância mínima (Manhattan) entre uma bomba recém-criada e a cabeça. */
  bombSafeRadius: number;
  /** Rejeita bombas que isolariam a cabeça da cauda no momento da criação. */
  fairBombs: boolean;
  /** Passos sem comer antes de declarar a partida travada (0 = desativado). */
  stallLimitTicks: number;
  // ---------------------------------------------------- fluxo da partida (ms)
  /** Comemoração / tela de derrota antes do painel de resultados. */
  endHoldMs: number;
  /** Painel de resultados (contagem regressiva para a próxima partida). */
  resultsMs: number;
  /** Limpeza do tabuleiro e criação da nova cobra. */
  restartingMs: number;
  /** Mensagem GET READY. */
  readyMs: number;
  /** Duração de cada número da contagem (3, 2, 1). */
  countdownStepMs: number;
  /** Número inicial da contagem regressiva. */
  countdownFrom: number;
  /** Duração do GO! (a movimentação começa ao fim dele). */
  goMs: number;
  /** Exibir o painel de resultados também após derrota. */
  showResultsOnDefeat: boolean;
  /** Semente do gerador aleatório (reprodutibilidade). */
  seed: number;
  /** Liga a geração natural de itens por faixas de ocupação. */
  naturalSpawn: boolean;
  /** Faixas de ocupação (ordenadas por `upTo`). */
  spawnTiers: SpawnTier[];
  /** Máximo de maçãs naturais repostas por passo. */
  naturalAppleRefillPerTick: number;
  /**
   * Curva de redução progressiva das maçãs NATURAIS (interpolação linear entre
   * os pontos). Vazia = usa `spawnTiers.apples` (comportamento antigo).
   * Acima de `endgameThreshold` vale `endgameMaxNaturalApples`.
   */
  naturalAppleCurve: AppleCurvePoint[];
  /**
   * Reposição após redução de comprimento (bomba): 1 maçã a cada N passos
   * até atingir a nova quantidade ideal — evita surgirem muitas de uma vez.
   */
  naturalRestoreIntervalTicks: number;
  /**
   * Quando a quantidade ideal de maçãs naturais é baixa (≤ este valor), cada
   * nova maçã nasce numa célula livre e ACESSÍVEL a até
   * `scarceSpawnMaxDistance` passos da cabeça — mantém a coleta fluindo
   * mesmo com bombas no caminho. 0 = desativado.
   */
  scarceAppleThreshold: number;
  scarceSpawnMaxDistance: number;
  /**
   * Maçãs naturais nascem (aleatoriamente) só em células que a cobra ainda vai
   * percorrer — nunca "atrás" dela, onde ficariam abandonadas até a cauda passar.
   */
  spawnOnFuturePath: boolean;
  /** Intervalo (em passos) entre reposições de bombas naturais. */
  naturalBombIntervalTicks: number;
  /** Vida útil das bombas naturais: sorteada entre min e max (expiração gradual). */
  naturalBombTtlMin: number;
  naturalBombTtlMax: number;
  /** Distância mínima entre bombas naturais e a cabeça. */
  naturalBombSafeRadius: number;
  /** Segmentos ganhos por maçã. */
  growthPerApple: number;
  /** Segmentos perdidos ao consumir uma bomba. */
  bombShrink: number;
  /** Comprimento mínimo (bombas nunca reduzem abaixo disso). */
  minLength: number;
  /** Pontos por maçã (independente do comprimento físico). */
  scorePerApple: number;
  /** Pontos perdidos por bomba. */
  bombPenalty: number;

  // ------------------------------------------- distribuição variável de maçãs
  /** Chance de uma maçã natural nascer perto de outra (pequenos agrupamentos). */
  appleClusterChance: number;
  /** Raio (Manhattan) dos agrupamentos. */
  appleClusterRadius: number;

  // ------------------------------------------------- fase final (maçãs naturais)
  /** Ativa a redução de maçãs naturais na fase final. */
  endgameAppleLimitEnabled: boolean;
  /** Ocupação (0..1) que ativa a fase final. */
  endgameThreshold: number;
  /** Máximo de maçãs NATURAIS na fase final. */
  endgameMaxNaturalApples: number;
  /** Passos de espera para repor a maçã natural (0 = imediato). */
  endgameRefillDelayTicks: number;
  /** Ao cair abaixo do limiar (bomba), volta à distribuição normal. */
  endgameRestoreOnShrink: boolean;
  /**
   * Distância máxima (passos, a partir da cabeça) da célula acessível onde a
   * maçã natural da fase final nasce. 0 = qualquer célula acessível.
   */
  endgameSpawnMaxDistance: number;

  // ------------------------------------------------------ eventos especiais
  specialEventsEnabled: boolean;
  /** Intervalo entre eventos, em ms de jogo ativo. */
  specialIntervalMs: number;
  goldenAppleEnabled: boolean;
  specialBombEnabled: boolean;
  /** Primeiro evento da sequência alternada. */
  specialFirstKind: SpecialKind;
  /** Maçãs vermelhas geradas ao consumir a maçã dourada. */
  goldenAppleSpawnCount: number;
  /** Crescimento ao consumir a maçã dourada. */
  goldenAppleGrowth: number;
  /** Pontos da maçã dourada. */
  goldenAppleScore: number;
  /** Bombas geradas ao consumir o item especial. */
  specialBombSpawnCount: number;
  /** Penalidade direta (segmentos) do item especial — 0 = desativada. */
  specialBombDirectShrink: number;
  /** Pontos do item especial (negativo = penalidade direta). */
  specialBombScore: number;
  /** Item especial não consumido volta como evento pendente na próxima rodada. */
  specialKeepPendingBetweenRounds: boolean;
  /** Itens gerados por eventos (fila) seguem para a próxima rodada. */
  specialCarryQueuedItems: boolean;
  /** Distância mínima entre um item especial recém-criado e a cabeça. */
  specialSafeRadius: number;
}

export interface Bomb {
  cell: Cell;
  /** Passos restantes até expirar (Infinity se permanente). */
  ttl: number;
  origin: ItemOrigin;
}

export interface AIDecision {
  direction: Direction;
  mode: AIMode;
  /** Caminho planejado (sem incluir a cabeça) — útil para depuração visual. */
  path: Cell[];
}

export interface GameStats {
  wins: number;
  losses: number;
  /** Maçãs comidas em todas as partidas. */
  applesTotal: number;
  rounds: number;
  bestLength: number;
  bombsEaten: number;
  bestScore: number;
  specialsConsumed: number;
}

export interface GameState {
  readonly config: GameConfig;
  /** Estado do fluxo da partida. */
  flow: FlowState;
  /** Tempo (ms) no estado de fluxo atual. */
  flowTimeMs: number;
  phase: Phase;
  paused: boolean;
  endReason: EndReason | null;
  /** Corpo da cobrinha, cabeça primeiro. */
  snake: Cell[];
  /** Posição da cabeça no passo anterior (para interpolação visual). */
  prevHead: Cell;
  /** Cauda removida no último passo (null se cresceu). */
  removedTail: Cell | null;
  /**
   * Células removidas da cauda no último passo, da nova cauda para fora
   * (1 célula num passo normal, várias ao consumir bomba) — usadas para
   * animar a retração sem saltos.
   */
  retracted: Cell[];
  /** Crescimento pendente (segmentos a ganhar nos próximos passos). */
  pendingGrowth: number;
  /** Pontuação da partida. */
  roundScore: number;
  roundBombs: number;
  apples: Set<Cell>;
  /** Origem de cada maçã no tabuleiro (ausente = tratada como presente). */
  appleOrigin: Map<Cell, ItemOrigin>;
  bombs: Map<Cell, Bomb>;
  /**
   * Fila de PRESENTES aguardando célula livre. Itens naturais nunca entram
   * na fila: só nascem quando há espaço. A fila sobrevive entre partidas
   * e não interfere no fim de jogo.
   */
  queue: ItemKind[];
  /** Fila de itens gerados por eventos especiais (origem SPECIAL_EVENT). */
  specialQueue: ItemKind[];
  /** Item especial ativo (no máximo um). */
  special: SpecialItem | null;
  /** Fase final ativa (limite de maçãs naturais). */
  endgameActive: boolean;
  /** Passos sem nenhuma maçã natural (para o atraso de reposição). */
  naturalShortageTicks: number;
  /** Meta natural do passo anterior (detecta aumento por encolhimento). */
  lastNaturalTarget: number;
  /** Reposição gradual em andamento após redução de comprimento. */
  naturalRestoring: boolean;
  roundSpecials: number;
  tick: number;
  ticksSinceApple: number;
  roundApples: number;
  roundTimeMs: number;
  stats: GameStats;
  lastDecision: AIDecision | null;
}

/** Comandos aceitos pelo motor — único ponto de entrada externo. */
export type GameCommand =
  | { type: 'ADD_APPLES'; count: number; source?: string }
  | { type: 'ADD_BOMBS'; count: number; source?: string }
  | { type: 'SET_SPEED'; ticksPerSecond: number }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'TOGGLE_PAUSE' }
  | { type: 'RESTART' }
  /** Pula o painel de resultados e inicia a próxima rodada. */
  | { type: 'SKIP_RESULTS' }
  /** Controle de teste: gera um evento especial agora. */
  | { type: 'SPAWN_SPECIAL'; kind: SpecialKind };

/** Visão somente-leitura usada pelo "cérebro" da cobrinha. */
export interface WorldView {
  width: number;
  height: number;
  snake: readonly Cell[];
  apples: ReadonlySet<Cell>;
  bombs: ReadonlySet<Cell>;
  pendingGrowth: number;
  rules: SizeRules;
  /** Itens especiais coletáveis: célula → crescimento ao consumir. */
  specials: ReadonlyMap<Cell, number>;
}

/** Qualquer estratégia de controle (IA, script de teste, futuro modo manual). */
export interface SnakeBrain {
  decide(world: WorldView): AIDecision;
  reset?(): void;
  /**
   * Opcional: células livres que o cérebro alcançará em breve (à frente no seu
   * trajeto). O motor usa como preferência ao posicionar as poucas maçãs
   * naturais da fase de escassez — continuam livres e acessíveis.
   */
  preferredSpawnCells?(world: WorldView, minAhead?: number, maxAhead?: number): Cell[];
}

export type GameEvent =
  | { type: 'roundStarted'; round: number }
  | { type: 'appleEaten'; cell: Cell; length: number; origin: ItemOrigin; points: number }
  | { type: 'bombEaten'; cell: Cell; length: number; origin: ItemOrigin; shrink: number; points: number }
  | { type: 'itemsAdded'; kind: ItemKind; placed: number; queued: number; source?: string }
  | { type: 'bombExpired'; cell: Cell }
  | {
      type: 'gameOver';
      phase: Phase;
      reason: EndReason;
      length: number;
      timeMs: number;
      round: number;
      apples: number;
      bombs: number;
      score: number;
      specials: number;
    }
  | { type: 'flowChanged'; from: FlowState; to: FlowState }
  /** Contagem regressiva: 3, 2, 1 e 0 (= GO!). */
  | { type: 'countdownTick'; value: number }
  | { type: 'specialSpawned'; kind: SpecialKind; cell: Cell }
  | { type: 'specialQueued'; kind: SpecialKind; pending: number }
  | {
      type: 'specialConsumed';
      kind: SpecialKind;
      cell: Cell;
      points: number;
      spawnedKind: ItemKind;
      placed: number;
      queued: number;
    }
