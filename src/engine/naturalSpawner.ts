import type { Grid } from './grid';
import type { Rng } from './rng';
import {
  bombCellAllowed,
  freeCells,
  placeApple,
  placeBomb,
  reachability,
  shuffleInPlace,
} from './spawner';
import type { AppleCurvePoint, Cell, GameConfig, GameState, SpawnTier } from './types';

export const DEFAULT_SPAWN_TIERS: SpawnTier[] = [
  { upTo: 0.25, apples: 40, bombs: 8 },
  { upTo: 0.5, apples: 25, bombs: 5 },
  { upTo: 0.75, apples: 15, bombs: 3 },
  { upTo: 0.9, apples: 8, bombs: 1 },
  { upTo: 1, apples: 3, bombs: 0 },
];

/**
 * Curva padrão de maçãs naturais (v1.4). Entre os pontos a quantidade é
 * interpolada; até 25% vale 40; a partir do início da fase final (70%) vale
 * `endgameMaxNaturalApples` (1).
 */
export const DEFAULT_APPLE_CURVE: AppleCurvePoint[] = [
  { occupancy: 0.25, apples: 40 },
  { occupancy: 0.4, apples: 25 },
  { occupancy: 0.5, apples: 15 },
  { occupancy: 0.55, apples: 12 },
  { occupancy: 0.6, apples: 8 },
  { occupancy: 0.65, apples: 4 },
  { occupancy: 0.68, apples: 2 },
  { occupancy: 0.7, apples: 1 },
];

/** Quantidade ideal pela curva (interpolação linear, arredondada). */
export function curveApples(curve: readonly AppleCurvePoint[], occ: number): number {
  if (curve.length === 0) return 0;
  if (occ <= curve[0].occupancy) return curve[0].apples;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (occ <= b.occupancy) {
      const t = (occ - a.occupancy) / Math.max(1e-9, b.occupancy - a.occupancy);
      return Math.round(a.apples + (b.apples - a.apples) * t);
    }
  }
  return curve[curve.length - 1].apples;
}

/** Fração do tabuleiro ocupada pela cobrinha (0..1). */
export function occupancy(state: GameState, grid: Grid): number {
  return state.snake.length / grid.size;
}

/** Faixa correspondente à ocupação. Limites são exclusivos: 25% já cai na 2ª faixa. */
export function tierFor(tiers: readonly SpawnTier[], occ: number): SpawnTier {
  for (const t of tiers) if (occ < t.upTo) return t;
  return tiers[tiers.length - 1];
}

export function countByOrigin(state: GameState): {
  naturalApples: number;
  giftApples: number;
  specialApples: number;
  naturalBombs: number;
  giftBombs: number;
  specialBombs: number;
} {
  let naturalApples = 0;
  let specialApples = 0;
  for (const c of state.apples) {
    const o = state.appleOrigin.get(c);
    if (o === 'natural') naturalApples++;
    else if (o === 'special') specialApples++;
  }
  let naturalBombs = 0;
  let specialBombs = 0;
  for (const b of state.bombs.values()) {
    if (b.origin === 'natural') naturalBombs++;
    else if (b.origin === 'special') specialBombs++;
  }
  return {
    naturalApples,
    giftApples: state.apples.size - naturalApples - specialApples,
    specialApples,
    naturalBombs,
    giftBombs: state.bombs.size - naturalBombs - specialBombs,
    specialBombs,
  };
}

export interface NaturalSpawnResult {
  apples: number;
  bombs: number;
}

/**
 * Atualiza a fase final (limite de maçãs NATURAIS) conforme a ocupação.
 * Ativa ao atingir `endgameThreshold`; ao cair abaixo (ex.: bomba) volta à
 * distribuição normal se `endgameRestoreOnShrink`; reativa ao voltar ao limiar.
 */
export function updateEndgame(state: GameState, grid: Grid, config: GameConfig): boolean {
  if (!config.endgameAppleLimitEnabled) {
    state.endgameActive = false;
    return false;
  }
  const occ = occupancy(state, grid);
  if (occ >= config.endgameThreshold) state.endgameActive = true;
  else if (config.endgameRestoreOnShrink) state.endgameActive = false;
  return state.endgameActive;
}

/**
 * Quantidade ideal de maçãs naturais para o estado atual: curva progressiva
 * (ou faixas, se a curva estiver vazia) + limite da fase final.
 */
export function naturalAppleTarget(state: GameState, grid: Grid, config: GameConfig): number {
  const occ = occupancy(state, grid);
  // Redução da fase final desativada: acima do limiar valem as faixas.
  const useCurve =
    config.naturalAppleCurve.length > 0 && (config.endgameAppleLimitEnabled || occ < config.endgameThreshold);
  const base = useCurve ? curveApples(config.naturalAppleCurve, occ) : tierFor(config.spawnTiers, occ).apples;
  return state.endgameActive ? Math.min(base, config.endgameMaxNaturalApples) : base;
}

/**
 * Geração natural. Só conta e completa itens NATURAIS: presentes e itens de
 * eventos especiais nunca são removidos nem contam para o limite. Nunca
 * enfileira (só usa espaço livre).
 *
 * - `initial`: preenche a faixa inteira de uma vez (início da partida).
 * - Caso contrário: reposição gradual (maçãs por passo, bombas por intervalo).
 * - Fase final (≥ 70% por padrão): no máximo 1 maçã natural; as que já
 *   existiam são consumidas sem reposição; quando a última some, uma nova
 *   nasce numa célula livre e ACESSÍVEL (imediatamente, ou após o atraso).
 * - Distribuição variável: parte das maçãs nasce em pequenos agrupamentos.
 * Itens acima da meta não são removidos: maçãs são comidas e bombas
 * naturais expiram gradualmente (TTL sorteado).
 */
export function spawnNatural(
  state: GameState,
  grid: Grid,
  rng: Rng,
  config: GameConfig,
  initial: boolean,
  /** Preferências de posição (ex.: células à frente no trajeto da IA). */
  hint?: () => Cell[],
  /** Trajeto futuro completo (distribuição normal). */
  future?: () => Cell[],
): NaturalSpawnResult {
  const result: NaturalSpawnResult = { apples: 0, bombs: 0 };
  if (!config.naturalSpawn || config.spawnTiers.length === 0) return result;

  const endgame = updateEndgame(state, grid, config);
  const tier = tierFor(config.spawnTiers, occupancy(state, grid));
  const counts = countByOrigin(state);

  if (!initial) state.naturalShortageTicks = counts.naturalApples === 0 ? state.naturalShortageTicks + 1 : 0;

  // Reavaliada a cada passo: cresce → meta cai (reposição suspensa enquanto
  // houver excesso; o excesso é consumido naturalmente, nunca removido);
  // encolhe (bomba) → meta sobe e a reposição volta AOS POUCOS.
  const target = naturalAppleTarget(state, grid, config);
  if (!initial && state.lastNaturalTarget >= 0 && target > state.lastNaturalTarget) state.naturalRestoring = true;
  state.lastNaturalTarget = target;
  let appleDeficit = Math.max(0, target - counts.naturalApples);
  if (appleDeficit === 0) state.naturalRestoring = false;
  if (!initial) {
    appleDeficit = Math.min(appleDeficit, config.naturalAppleRefillPerTick);
    // Retomada após encolher: 1 maçã a cada N passos (sem rajadas).
    // Na fase final a única maçã é reposta imediatamente (regra própria).
    if (state.naturalRestoring && !endgame) {
      const every = Math.max(1, config.naturalRestoreIntervalTicks);
      appleDeficit = state.tick % every === 0 ? Math.min(appleDeficit, 1) : 0;
    }
  }
  if (endgame && !initial && state.naturalShortageTicks < config.endgameRefillDelayTicks) appleDeficit = 0;

  let bombDeficit = Math.max(0, tier.bombs - counts.naturalBombs);
  if (!initial) {
    const interval = Math.max(1, config.naturalBombIntervalTicks);
    bombDeficit = state.tick % interval === 0 ? Math.min(bombDeficit, 1) : 0;
  }
  if (appleDeficit === 0 && bombDeficit === 0) return result;

  const free = shuffleInPlace(freeCells(state, grid), rng);
  // Reserva: nunca ocupar todas as células livres com itens naturais.
  const budget = Math.max(0, free.length - 1);
  const used = new Uint8Array(grid.size);
  let usedCount = 0;
  let ptr = 0;
  // Distribuição normal restrita ao trajeto futuro (se o cérebro informar).
  const futureList = future && appleDeficit > 0 ? future() : [];
  const allowed = new Uint8Array(grid.size);
  for (const c of futureList) allowed[c] = 1;
  const restrict = futureList.length > 0;
  const nextFree = (): Cell | null => {
    while (ptr < free.length && (used[free[ptr]] || (restrict && !allowed[free[ptr]]))) ptr++;
    if (ptr < free.length) return free[ptr];
    if (!restrict) return null;
    // fallback: qualquer célula livre
    for (const c of free) if (!used[c]) return c;
    return null;
  };
  const freeMask = new Uint8Array(grid.size);
  for (const c of free) freeMask[c] = 1;
  const isFree = (c: Cell) => freeMask[c] === 1 && !used[c] && (!restrict || allowed[c] === 1);
  const take = (c: Cell) => {
    used[c] = 1;
    usedCount++;
  };

  const scarce = config.scarceAppleThreshold > 0 && target <= config.scarceAppleThreshold;
  if ((endgame || scarce) && appleDeficit > 0) {
    // Poucas maçãs (curva baixa) ou fase final: cada maçã natural nasce numa
    // célula livre e acessível, a uma distância curta da cabeça (configurável)
    // — a partida continua podendo ser concluída sem presentes, mesmo com
    // bombas no caminho.
    const { freeReachable: reach, dist } = reachability(state, grid);
    const maxD = endgame ? config.endgameSpawnMaxDistance : config.scarceSpawnMaxDistance;
    const reachable = new Uint8Array(grid.size);
    for (const c of reach) reachable[c] = 1;
    const preferred = hint ? hint().filter((c) => reachable[c] === 1) : [];
    for (let i = 0; i < appleDeficit && usedCount < budget; i++) {
      const all = reach.filter((c) => !used[c]);
      const ahead = preferred.filter((c) => !used[c]);
      const near = maxD > 0 ? all.filter((c) => dist[c] >= 2 && dist[c] <= maxD) : all;
      const options = ahead.length > 0 ? ahead : near.length > 0 ? near : all;
      const c = options.length > 0 ? rng.pick(options) : nextFree();
      if (c === null) break;
      take(c);
      placeApple(state, c, 'natural');
      result.apples++;
    }
  } else {
    // Maçãs primeiro: elas sempre ajudam a terminar a partida.
    for (let i = 0; i < appleDeficit && usedCount < budget; i++) {
      let c: Cell | null = null;
      // Pequenos agrupamentos: perto de uma maçã natural existente.
      if (rng.next() < config.appleClusterChance) {
        const naturals = [...state.apples].filter((a) => state.appleOrigin.get(a) === 'natural');
        if (naturals.length > 0) {
          const anchor = rng.pick(naturals);
          const r = Math.max(1, config.appleClusterRadius);
          const near: Cell[] = [];
          const ax = grid.x(anchor);
          const ay = grid.y(anchor);
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > r || (dx === 0 && dy === 0)) continue;
              if (!grid.inBounds(ax + dx, ay + dy)) continue;
              const cc = grid.idx(ax + dx, ay + dy);
              if (isFree(cc)) near.push(cc);
            }
          }
          if (near.length > 0) c = rng.pick(near);
        }
      }
      if (c === null) c = nextFree();
      if (c === null) break;
      take(c);
      placeApple(state, c, 'natural');
      result.apples++;
    }
  }

  if (bombDeficit > 0) {
    const rules = { safeRadius: config.naturalBombSafeRadius, fair: true };
    for (const c of free) {
      if (result.bombs >= bombDeficit || usedCount >= budget) break;
      if (used[c] || !bombCellAllowed(state, grid, c, rules)) continue;
      const ttl =
        config.naturalBombTtlMin + rng.int(Math.max(1, config.naturalBombTtlMax - config.naturalBombTtlMin + 1));
      take(c);
      placeBomb(state, c, ttl, 'natural');
      result.bombs++;
    }
  }
  return result;
}

/**
 * Garante ao menos uma maçã acessível: se nenhuma maçã é alcançável pela
 * cabeça mas há células livres alcançáveis, cria uma maçã natural ali.
 * Retorna true se precisou criar.
 */
export function ensureAccessibleApple(state: GameState, grid: Grid, rng: Rng): boolean {
  const { freeReachable, appleReachable } = reachability(state, grid);
  if (appleReachable || freeReachable.length === 0) return false;
  placeApple(state, rng.pick(freeReachable), 'natural');
  return true;
}
