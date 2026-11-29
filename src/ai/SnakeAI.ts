import { getGrid, type Grid } from '../engine/grid';
import { Rng } from '../engine/rng';
import type { AIDecision, AIMode, Cell, Direction, SnakeBrain, WorldView } from '../engine/types';
import {
  buildRandomHamiltonianCycle,
  cycleDistance,
  isBodyCycleOrdered,
  orderedPrefix,
  type HamiltonianCycle,
} from './hamiltonian';
import { repairCycle } from './cycleRepair';
import { aStar } from './pathfinding';
import { ProgressMonitor, type MonitorStats } from './progressMonitor';
import {
  distanceToTail,
  isGrowthCell,
  isStateSafe,
  isTargetCell,
  isTailReachable,
  legalMoves,
  reachableArea,
  simFromWorld,
  simulateMove,
  simulatePath,
  type SimState,
} from './simulation';

export interface SnakeAIOptions {
  /** Semente da aleatoriedade controlada. */
  seed: number;
  /** 0..1 — intensidade da aleatoriedade entre escolhas seguras e produtivas. */
  randomness: number;
  /** 0..1 — preferência por curvas (vs. linhas retas). */
  turnFrequency: number;
  /** 0..1 — intensidade dos zigue-zagues (padrão "escada"). */
  zigzagIntensity: number;
  /** 0..1 — preferência por espirais / curvas em U (giros no mesmo sentido). */
  spiralPreference: number;
  /** 0..1 — prioridade de coleta: quanto maior, menos desvio estético é tolerado. */
  applePriority: number;
  /** 0..1 — prioridade de explorar regiões pouco visitadas. */
  explorationPriority: number;
  /** Passos sem comer até urgência máxima (0 = 1.5 × células). */
  noProgressLimit: number;
  /** 0..1 — sensibilidade da detecção de ciclos repetitivos. */
  loopSensitivity: number;
  /** Folga mínima (células) mantida à frente da cauda ao pegar atalhos. */
  shortcutMargin: number;
  /** Comprimento máximo para (re)adquirir um ciclo-guia compatível com o corpo. */
  acquireMaxLength: number;
  /** Modo livre: a cada quantos passos tentar o reparo do ciclo. */
  repairInterval: number;
  /** Limite de nós da busca de reparo. */
  repairBudget: number;
  /** 0..1 — prioridade dos itens especiais (desconto de distância no planejamento). */
  specialPriority: number;
  /**
   * Desconto de distância da maçã dourada (passos): com o padrão, a cobra vai
   * até ela antes das maçãs comuns, mesmo que estejam mais perto.
   */
  goldenPriorityBonus: number;
  /**
   * Custo (em passos) de cada maçã que um atalho deixaria para trás. Entra na
   * comparação de rotas: a cobra só abandona uma maçã do caminho se o atalho
   * compensar de verdade. 0 = comportamento anterior.
   */
  skipCostSteps: number;
  /**
   * 0..1 — preferência por seguir em linha reta quando a reta é segura e não
   * atrasa a coleta (curvas passam a precisar de um motivo).
   */
  straightPreference: number;
  /** Maçã a até N passos: rota mais curta sem tolerância estética. */
  nearAppleRadius: number;
  /** 0..1 — corredores mais retos no ciclo-guia (menos curvas forçadas). */
  cycleStraightness: number;
  /**
   * Recalcular o corredor para incluir uma maçã próxima que ficou "atrás" no
   * ciclo (vão deixado por atalhos). Raio em passos; 0 = desativado.
   */
  rerouteRadius: number;
  /** Ocupação máxima (0..1) em que o recálculo é tentado. */
  rerouteMaxOccupancy: number;
  /** A cada quantos passos o recálculo pode ser tentado. */
  rerouteInterval: number;
}

export const DEFAULT_AI_OPTIONS: SnakeAIOptions = {
  seed: 1,
  randomness: 0.35,
  turnFrequency: 0.6,
  zigzagIntensity: 0.6,
  spiralPreference: 0.5,
  applePriority: 0.75,
  explorationPriority: 0.5,
  noProgressLimit: 0,
  loopSensitivity: 0.6,
  shortcutMargin: 2,
  acquireMaxLength: 24,
  repairInterval: 3,
  repairBudget: 30_000,
  specialPriority: 0.8,
  goldenPriorityBonus: 60,
  skipCostSteps: 12,
  straightPreference: 0.7,
  nearAppleRadius: 4,
  cycleStraightness: 0.6,
  // Desligado por padrão: cria corredores com curvas sem objetivo (≈ 53% de
  // curvas). A distribuição no trajeto futuro resolve sem mudar o movimento.
  rerouteRadius: 0,
  rerouteMaxOccupancy: 0.7,
  rerouteInterval: 1,
};

/** Perfil de comportamento por faixa de ocupação. */
interface Profile {
  upTo: number;
  /** Tolerância (passos extras) para escolher uma rota mais bonita. */
  slack: number;
  turn: number;
  zigzag: number;
  spiral: number;
  explore: number;
  /** Preferência por encostar em paredes/corpo (preencher espaços internos). */
  compact: number;
  /** Preferência por saltos curtos no corredor (preservar espaço à frente). */
  smallJump: number;
  /** Peso da preferência por linha reta (espaço aberto). */
  straight: number;
}

const PROFILES: Profile[] = [
  // 0–25%: livre e eficiente
  { upTo: 0.25, slack: 0, turn: 0.35, zigzag: 0.45, spiral: 0.2, explore: 0.3, compact: 0, smallJump: 0.2, straight: 1 },
  // 25–50%: mais curvas e zigue-zagues
  { upTo: 0.5, slack: 1, turn: 0.8, zigzag: 1, spiral: 0.45, explore: 0.4, compact: 0.15, smallJump: 0.4, straight: 0.9 },
  // 50–75%: geometria e espaços internos
  { upTo: 0.75, slack: 2, turn: 0.75, zigzag: 0.7, spiral: 1, explore: 0.7, compact: 0.5, smallJump: 0.6, straight: 0.65 },
  // 75–90%: compacto, espirais e zigue-zagues
  { upTo: 0.9, slack: 1, turn: 0.6, zigzag: 0.85, spiral: 0.9, explore: 0.3, compact: 0.9, smallJump: 0.9, straight: 0.35 },
  // 90–100%: sobrevivência e preenchimento
  { upTo: 1.01, slack: 0, turn: 0.2, zigzag: 0.3, spiral: 0.3, explore: 0, compact: 1.2, smallJump: 1.5, straight: 0.15 },
];

export interface AIStats extends MonitorStats {
  decisions: number;
  modes: Record<string, number>;
  /** Decisões em que a única opção segura era seguir o ciclo estritamente. */
  strictCycle: number;
  /** Decisões (no corredor) em que o sucessor do ciclo foi escolhido entre alternativas. */
  successorChosen: number;
  /** Decisões que saíram do traçado do ciclo (atalhos/curvas livres). */
  offCycle: number;
  cyclesAcquired: number;
  /** Vezes em que o reparo devolveu a cobra ao corredor seguro. */
  cyclesRepaired: number;
  /** Decisões tomadas no modo livre. */
  freeSteps: number;
  /** Corredores recalculados para buscar uma maçã próxima. */
  reroutes: number;
  /** Por fase de ocupação: [forçado, sucessor escolhido, fora do ciclo]. */
  phaseChoice: number[][];
}

const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' };
const CLOCKWISE: Record<Direction, Direction> = { up: 'right', right: 'down', down: 'left', left: 'up' };

/**
 * IA híbrida adaptativa (v1.2).
 *
 * A) CORREDOR SEGURO (regime principal). Um ciclo Hamiltoniano aleatório em
 *    labirinto é sorteado por partida e serve como GUIA DE SEGURANÇA, não
 *    como trilho: a cabeça pode ir para qualquer célula à frente no ciclo
 *    que não ultrapasse a cauda (corpo permanece "ordenado"). Com crescimento
 *    de 1 por maçã isso é provadamente livre de colisões. Dentro do corredor a
 *    escolha é livre: menor rota monotônica até maçãs, curvas, zigue-zagues,
 *    espirais, exploração e aleatoriedade controlada — ponderados por fase.
 *
 * B) MODO LIVRE (reserva, quando o corpo não está ordenado): A* até maçãs,
 *    simulação do caminho completo, validação de cauda/espaço, monitor de
 *    progresso (fome, laços, regiões esquecidas, maçãs antigas) e fuga
 *    planejada de ciclos repetitivos.
 *
 * Bombas são consumíveis: tratadas como células comuns (sem desvio
 * deliberado); a simulação aplica o encolhimento.
 */
export class SnakeAI implements SnakeBrain {
  readonly opts: SnakeAIOptions;
  private rng: Rng;
  private cycle: HamiltonianCycle | null = null;
  private monitor: ProgressMonitor;
  private dirs: Direction[] = [];
  private firstDecision = true;
  private tickCount = 0;
  private counters = SnakeAI.emptyCounters();

  private static emptyCounters() {
    return {
      decisions: 0,
      modes: {} as Record<string, number>,
      strictCycle: 0,
      successorChosen: 0,
      offCycle: 0,
      cyclesAcquired: 0,
      cyclesRepaired: 0,
      reroutes: 0,
      freeSteps: 0,
      phaseChoice: [0, 1, 2, 3, 4].map(() => [0, 0, 0]),
    };
  }

  constructor(options: Partial<SnakeAIOptions> = {}) {
    this.opts = { ...DEFAULT_AI_OPTIONS, ...options };
    this.rng = new Rng(this.opts.seed);
    this.monitor = new ProgressMonitor({
      noProgressLimit: this.opts.noProgressLimit,
      loopSensitivity: this.opts.loopSensitivity,
    });
  }

  reset(): void {
    this.cycle = null;
    this.dirs = [];
    this.firstDecision = true;
    this.monitor.reset();
  }

  get stats(): AIStats {
    return {
      ...this.monitor.stats,
      ...this.counters,
      modes: { ...this.counters.modes },
      phaseChoice: this.counters.phaseChoice.map((r) => [...r]),
    };
  }

  get currentCycle(): HamiltonianCycle | null {
    return this.cycle;
  }

  get progress(): ProgressMonitor {
    return this.monitor;
  }

  resetStats(): void {
    this.counters = SnakeAI.emptyCounters();
    Object.assign(this.monitor.stats, { maxHunger: 0, loopsDetected: 0, loopsRecovered: 0 });
  }

  decide(world: WorldView): AIDecision {
    const grid = getGrid(world.width, world.height);
    this.monitor.observe(world, grid);
    const sim = simFromWorld(world);
    const head = sim.snake[0];
    const legal = legalMoves(grid, sim);

    let next: Cell;
    let mode: AIMode;
    let path: Cell[] = [];

    if (legal.length === 0) {
      next = grid.neighbors(head)[0];
      mode = 'none';
    } else {
      this.ensureCycle(grid, sim);
      this.rerouteToGolden(grid, sim);
      this.rerouteToNearbyApple(grid, sim);
      const corridor =
        this.cycle && orderedPrefix(this.cycle, sim.snake) > 0
          ? this.corridorDecision(grid, this.cycle, sim, legal)
          : null;
      if (corridor) {
        ({ next, mode, path } = corridor);
      } else {
        ({ next, mode, path } = this.freeDecision(grid, sim, legal));
      }
    }

    const direction = grid.direction(head, next);
    this.dirs.push(direction);
    if (this.dirs.length > 8) this.dirs.shift();
    this.counters.decisions++;
    this.counters.modes[mode] = (this.counters.modes[mode] ?? 0) + 1;
    return { direction, mode, path };
  }

  /**
   * Células livres à frente no corredor seguro (entre `minAhead` e `maxAhead`
   * passos do ciclo), que a cobra percorrerá em breve. Usadas pelo motor como
   * preferência para posicionar maçãs escassas. Vazio fora do corredor.
   */
  preferredSpawnCells(world: WorldView, minAhead = 6, maxAhead = 24): Cell[] {
    const cycle = this.cycle;
    if (!cycle) return [];
    const snake = world.snake;
    const K = orderedPrefix(cycle, snake);
    if (K === 0) return [];
    const n = cycle.length;
    const head = snake[0];
    const D = K <= 1 ? n : cycleDistance(cycle, head, snake[K - 1]);
    const hp = cycle.position[head];
    const out: Cell[] = [];
    const free = (c: Cell) =>
      cycle.position[c] >= 0 && !world.apples.has(c) && !world.bombs.has(c) && !world.specials.has(c);
    const hi = Math.min(maxAhead, D - 2);
    for (let k = Math.min(minAhead, Math.max(1, hi)); k <= hi; k++) {
      const c = cycle.order[(hp + k) % n];
      if (free(c)) out.push(c);
    }
    // Pouco espaço à frente: aceita também as células mais próximas da cabeça
    // no corredor (ainda são alcançadas em poucos passos, sem dar a volta).
    if (out.length === 0) {
      for (let k = Math.min(minAhead - 1, hi); k >= 2; k--) {
        const c = cycle.order[(hp + k) % n];
        if (free(c)) out.push(c);
      }
    }
    // Só sem nenhuma célula à frente recorre aos vãos atrás da cauda — antes,
    // vãos eram misturados às células à frente e sorteados juntos, e a maçã
    // caía atrás da cobra, exigindo uma volta inteira no corredor.
    if (out.length === 0 && K === snake.length) {
      // Pouco espaço à frente (cabeça colada na cauda): os vãos logo depois da
      // cauda são os primeiros a se abrir quando a cobra anda.
      const body = new Set(snake);
      const tp = cycle.position[snake[snake.length - 1]];
      for (let k = 1; k < n && out.length < 20; k++) {
        const c = cycle.order[(tp + k) % n];
        if (c === head) break;
        if (!body.has(c) && free(c)) out.push(c);
      }
    }
    return out;
  }

  // ------------------------------------------------------------ ciclo-guia

  /** Sorteia ciclos até achar um em que o corpo atual esteja ordenado. */
  private ensureCycle(grid: Grid, sim: SimState): void {
    const len = sim.snake.length;
    const prefix = this.cycle ? orderedPrefix(this.cycle, sim.snake) : 0;
    const ordered = prefix > 0;
    this.tickCount++;
    const repair = () =>
      repairCycle(
        grid,
        sim.snake,
        this.opts.repairBudget,
        () => this.rng.next(),
        this.applesByDistance(grid, sim),
        sim.growth,
        sim.apples,
      );
    // Ciclo parcial ou com segmentos de saída: tenta ampliar periodicamente.
    if (ordered && (this.cycle!.length < grid.size || prefix < len)) {
      const endgame = grid.size - len <= 24;
      if (endgame || this.tickCount % Math.max(1, this.opts.repairInterval) === 0) {
        const better = repair();
        if (better) {
          const aheadOld = this.applesAhead(this.cycle!, sim);
          const aheadNew = this.applesAhead(better, sim);
          const gain = better.length > this.cycle!.length && aheadNew >= Math.min(1, aheadOld);
          const feeds = aheadOld === 0 && aheadNew > 0;
          // Com segmentos de saída, o que importa é a folga de tempo do plano.
          const tight = prefix < len;
          const roomier = this.timeSlack(better, sim) > this.timeSlack(this.cycle!, sim);
          if (tight ? roomier : gain || feeds) {
            this.cycle = better;
            this.counters.cyclesRepaired++;
          }
        }
      }
      return;
    }
    let attempts = 0;
    if (!ordered && len <= this.opts.acquireMaxLength) attempts = this.firstDecision ? 400 : 8;
    // Variedade extra no início: troca de guia ocasional enquanto é barato.
    else if (ordered && len <= 10 && this.rng.next() < 0.03) attempts = 4;
    this.firstDecision = false;
    const random = () => this.rng.next();
    if (!ordered && len > this.opts.acquireMaxLength) {
      // Corpo grande fora de ordem: reparo (caminho Hamiltoniano cabeça→cauda).
      if (this.tickCount % Math.max(1, this.opts.repairInterval) === 0) {
        const repaired = repair();
        if (repaired) {
          this.cycle = repaired;
          this.counters.cyclesRepaired++;
        }
      }
      return;
    }
    for (let i = 0; i < attempts; i++) {
      const c = buildRandomHamiltonianCycle(grid, random, this.opts.cycleStraightness);
      if (!c) return; // dimensões ímpares: só modo livre
      if (isBodyCycleOrdered(c, sim.snake)) {
        this.cycle = c;
        this.counters.cyclesAcquired++;
        return;
      }
    }
  }

  /** Até 4 maçãs, das mais próximas para as mais distantes (waypoints do reparo). */
  private applesByDistance(grid: Grid, sim: SimState): Cell[] {
    const head = sim.snake[0];
    return [...sim.specials.keys(), ...sim.apples]
      .sort((a, b) => grid.manhattan(head, a) - grid.manhattan(head, b))
      .slice(0, 4);
  }

  /**
   * Folga de tempo de um ciclo para o corpo atual: células à frente da cabeça
   * menos (segmentos de saída + crescimento + maçãs à frente). Negativa = plano
   * apertado demais. Sem segmentos de saída a folga é a distância à cauda.
   */
  private timeSlack(cycle: HamiltonianCycle, sim: SimState): number {
    const K = orderedPrefix(cycle, sim.snake);
    if (K === 0) return -Infinity;
    const head = sim.snake[0];
    const D = K <= 1 ? cycle.length : cycleDistance(cycle, head, sim.snake[K - 1]);
    const E = sim.snake.length - K;
    let ahead = 0;
    for (const a of sim.apples) {
      if (cycle.position[a] < 0) continue;
      const d = cycleDistance(cycle, head, a);
      if (d > 0 && d < D) ahead++;
    }
    return D - E - sim.growth - ahead;
  }

  /** Maçãs no trecho do ciclo à frente da cabeça (antes da cauda). */
  private applesAhead(cycle: HamiltonianCycle, sim: SimState): number {
    const len = sim.snake.length;
    const head = sim.snake[0];
    const D = len <= 1 ? cycle.length : cycleDistance(cycle, head, sim.snake[len - 1]);
    let count = 0;
    for (const a of sim.apples) {
      if (cycle.position[a] < 0) continue;
      const d = cycleDistance(cycle, head, a);
      if (d > 0 && d < D) count++;
    }
    return count;
  }

  private profile(sim: SimState, grid: Grid): Profile {
    return PROFILES[this.phaseIndex(sim, grid)];
  }

  /**
   * Maçã dourada "atrás" no corredor: recalcula o corredor (reparo de ciclo)
   * passando por ela. Só aceita corredores que cobrem o tabuleiro inteiro e
   * mantêm o corpo ordenado — a garantia contra colisões não muda.
   */
  private rerouteToGolden(grid: Grid, sim: SimState): void {
    const cycle = this.cycle;
    if (!cycle || this.tickCount % 3 !== 0) return;
    const golden = [...sim.specials].find(([, v]) => v > 0)?.[0];
    if (golden === undefined) return;
    const len = sim.snake.length;
    if (orderedPrefix(cycle, sim.snake) !== len) return;
    const head = sim.snake[0];
    // Distância pelo corredor (∞ se estiver "atrás").
    const route = (cyc: HamiltonianCycle) => {
      if (cyc.position[golden] < 0) return Infinity;
      const lim = len <= 1 ? cyc.length : cycleDistance(cyc, head, sim.snake[len - 1]);
      const k = cycleDistance(cyc, head, golden);
      return k > 0 && k < lim ? k : Infinity;
    };
    const direct = grid.manhattan(head, golden);
    const now = route(cycle);
    if (now <= direct * 2 + 6) return; // o corredor atual já leva até ela sem grande volta
    const c = repairCycle(grid, sim.snake, this.opts.repairBudget, () => this.rng.next(), [golden], sim.growth, sim.apples);
    if (!c || c.length !== grid.size || orderedPrefix(c, sim.snake) !== len) return;
    if (route(c) >= now) return; // só troca se encurtar de verdade
    this.cycle = c;
    this.counters.reroutes++;
  }

  /**
   * Prioriza maçãs próximas sem abrir mão da segurança: se a maçã mais perto
   * (caminho real pelo tabuleiro) ficou "atrás" no corredor — num vão deixado
   * por um atalho — reconstrói o corredor (reparo de ciclo) passando por ela.
   * O corpo continua ordenado no novo ciclo, então a garantia contra colisões
   * se mantém; o restante da decisão (estilo, retas, zigue-zagues) não muda.
   */
  private rerouteToNearbyApple(grid: Grid, sim: SimState): void {
    const o = this.opts;
    const cycle = this.cycle;
    if (!cycle || o.rerouteRadius <= 0) return;
    const len = sim.snake.length;
    if ((len + sim.growth) / grid.size > o.rerouteMaxOccupancy) return;
    if (this.tickCount % Math.max(1, o.rerouteInterval) !== 0) return;
    if (orderedPrefix(cycle, sim.snake) !== len) return; // só no regime normal

    // Maçãs mais próximas pelo caminho real (BFS pelas células livres).
    const head = sim.snake[0];
    const mask = new Uint8Array(grid.size);
    for (let i = 0; i < len - 1; i++) mask[sim.snake[i]] = 1;
    const dist = new Int32Array(grid.size).fill(-1);
    const queue: Cell[] = [head];
    dist[head] = 0;
    const near: Array<{ c: Cell; d: number }> = [];
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      if (dist[c] >= o.rerouteRadius) continue;
      for (const nb of grid.neighbors(c)) {
        if (dist[nb] !== -1 || mask[nb]) continue;
        dist[nb] = dist[c] + 1;
        if (isTargetCell(sim, nb)) near.push({ c: nb, d: dist[nb] });
        queue.push(nb);
      }
    }
    if (near.length === 0) return;

    // Alguma maçã próxima já está bem servida pelo corredor atual?
    const reachableSoon = (cyc: HamiltonianCycle, c: Cell, d: number) => {
      if (cyc.position[c] < 0) return false;
      const k = cycleDistance(cyc, head, c);
      const lim = len <= 1 ? cyc.length : cycleDistance(cyc, head, sim.snake[len - 1]);
      return k > 0 && k < lim && k <= d * 3 + 6;
    };
    if (near.some(({ c, d }) => reachableSoon(cycle, c, d))) return;

    near.sort((a, b) => a.d - b.d);
    const waypoints = near.slice(0, 3).map((x) => x.c);
    const rerouted = repairCycle(grid, sim.snake, o.repairBudget, () => this.rng.next(), waypoints, sim.growth, sim.apples);
    // Só aceita corredores que cobrem o tabuleiro inteiro: sobras isoladas
    // podem impedir o preenchimento final (vitória).
    if (!rerouted || rerouted.length !== grid.size || orderedPrefix(rerouted, sim.snake) !== len) return;
    if (!reachableSoon(rerouted, near[0].c, near[0].d)) return;
    this.cycle = rerouted;
    this.counters.reroutes++;
  }

  private phaseIndex(sim: SimState, grid: Grid): number {
    const occ = (sim.snake.length + sim.growth) / grid.size;
    const i = PROFILES.findIndex((p) => occ < p.upTo);
    return i < 0 ? PROFILES.length - 1 : i;
  }

  private countChoice(sim: SimState, grid: Grid, kind: 0 | 1 | 2): void {
    this.counters.phaseChoice[this.phaseIndex(sim, grid)][kind]++;
    if (kind === 0) this.counters.strictCycle++;
    else if (kind === 1) this.counters.successorChosen++;
    else this.counters.offCycle++;
  }

  // --------------------------------------------------- A) corredor seguro

  private corridorDecision(
    grid: Grid,
    cycle: HamiltonianCycle,
    sim: SimState,
    legal: Cell[],
  ): { next: Cell; mode: AIMode; path: Cell[] } | null {
    const n = cycle.length;
    const head = sim.snake[0];
    const hp = cycle.position[head];
    // K segmentos no ciclo; E segmentos "de saída" (fora do ciclo, perto da cauda).
    const K = orderedPrefix(cycle, sim.snake);
    const E = sim.snake.length - K;
    const D = K <= 1 ? n : cycleDistance(cycle, head, sim.snake[K - 1]);
    const g = sim.rules.growthPerApple;
    const prof = this.profile(sim, grid);
    const urg = this.monitor.urgency();
    const margin = this.opts.shortcutMargin + Math.round(prof.smallJump * 2);
    const specialBonus = Math.round(this.opts.specialPriority * 4);
    // Maçã dourada (crescimento > 0) acima de tudo; gerador de bombas: desconto leve.
    const bonusOf = (c: Cell) => ((sim.specials.get(c) ?? 0) > 0 ? this.opts.goldenPriorityBonus : specialBonus);

    // Distância monotônica (só avançando no ciclo, antes da cauda) até maçãs.
    const INF = 1 << 29;
    const dist = new Int32Array(grid.size).fill(INF);
    const next = new Int32Array(grid.size).fill(-1);
    for (let k = D - 1; k >= 1; k--) {
      const c = cycle.order[(hp + k) % n];
      if (sim.apples.has(c)) {
        dist[c] = 0;
        continue;
      }
      if (sim.specials.has(c)) {
        dist[c] = -bonusOf(c); // item especial: coletável com prioridade
        continue;
      }
      for (const nb of grid.neighbors(c)) {
        if (cycle.position[nb] < 0) continue; // fora de um ciclo parcial
        const kn = (cycle.position[nb] - hp + n) % n;
        if (kn > k && kn < D && dist[nb] + 1 < dist[c]) {
          dist[c] = dist[nb] + 1;
          next[c] = nb;
        }
      }
    }

    // Maçãs à frente (soma por distância no ciclo) — usado com segmentos de saída.
    const applesUpTo = new Int32Array(D + 1);
    for (let k = 1; k <= D; k++) {
      const has = k < D && isGrowthCell(sim, cycle.order[(hp + k) % n]) ? 1 : 0;
      applesUpTo[k] = applesUpTo[k - 1] + has;
    }

    // Candidatos que preservam a ordem do corpo (segurança garantida).
    const cands: Array<{ c: Cell; d: number; ad: number; skipped: number }> = [];
    for (const c of legal) {
      if (cycle.position[c] < 0) continue;
      const d = (cycle.position[c] - hp + n) % n;
      if (d < 1) continue;
      if (E > 0) {
        // Segmentos de saída: a cabeça só avança se b_K ainda tiver tempo de se soltar.
        if (d >= D) continue;
        const growthAfter = sim.growth + (isGrowthCell(sim, c) ? Math.max(g, sim.specials.get(c) ?? 0) : 0);
        const eAfter = growthAfter > 0 ? E : E - 1;
        const ahead = applesUpTo[D] - applesUpTo[d];
        if (D - d - 1 < eAfter + Math.max(0, growthAfter - 1) + ahead + 1) continue;
      } else if (d > 1) {
        if (d >= D) continue;
        const growthAfter = sim.growth + (isGrowthCell(sim, c) ? Math.max(g, sim.specials.get(c) ?? 0) : 0);
        const reserve = Math.max(0, growthAfter - 1) + Math.max(0, g - 1) * sim.apples.size + margin;
        if (D - d - 1 < reserve) continue;
      }
      let skipped = 0;
      for (let k = 1; k < d; k++) if (isTargetCell(sim, cycle.order[(hp + k) % n])) skipped++;
      const ad = sim.apples.has(c) ? 0 : sim.specials.has(c) ? -bonusOf(c) : dist[c];
      cands.push({ c, d, ad, skipped });
    }
    if (cands.length === 0 && E > 0) {
      // Plano apertado (maçãs novas surgiram à frente): segue o corredor pelo
      // menor salto — o trajeto que melhor preenche a região — enquanto o
      // reparo procura um fechamento com mais folga. Nunca é colisão imediata:
      // `legal` já exclui o corpo.
      let pick: { c: Cell; d: number } | null = null;
      for (const c of legal) {
        if (cycle.position[c] < 0) continue;
        const d = (cycle.position[c] - hp + n) % n;
        if (d >= 1 && d < D && (!pick || d < pick.d)) pick = { c, d };
      }
      if (!pick) return null;
      this.countChoice(sim, grid, 0);
      return { next: pick.c, mode: 'cycle', path: [pick.c] };
    }
    if (cands.length === 0) return null;
    if (cands.length === 1) {
      this.countChoice(sim, grid, cands[0].d === 1 ? 0 : 2);
      return { next: cands[0].c, mode: 'cycle', path: this.tracePath(cands[0].c, next, sim) };
    }

    // Custo real de cada rota: distância até a maçã + maçãs abandonadas pelo atalho.
    // Com maçã dourada no campo, ela tem prioridade: pular maçãs comuns não pesa.
    const goldenOnBoard = [...sim.specials.values()].some((v) => v > 0);
    const skipCost = goldenOnBoard ? 0 : this.opts.skipCostSteps;
    for (const x of cands) if (x.ad < INF && skipCost > 0) x.ad += x.skipped * skipCost;
    const bestAd = Math.min(...cands.map((x) => x.ad));
    // Maçã próxima: vai direto (sem tolerância estética).
    const slack =
      bestAd >= INF
        ? INF
        : urg > 0.5 || bestAd <= this.opts.nearAppleRadius
          ? 0
          : Math.round(prof.slack * (1.6 - this.opts.applePriority) * (1 - urg));
    const eligible = cands.filter((x) => x.ad <= bestAd + slack);

    let best = eligible[0];
    let bestScore = -Infinity;
    for (const x of eligible) {
      let s = this.styleScore(grid, sim, x.c, prof, urg);
      if (skipCost <= 0) s -= x.skipped * 1.5 * (this.opts.applePriority + 0.25);
      if (bestAd < INF) s -= 0.35 * (x.ad - bestAd);
      s -= prof.smallJump * ((x.d - 1) / Math.max(1, D)) * 3;
      if (s > bestScore) {
        bestScore = s;
        best = x;
      }
    }
    this.countChoice(sim, grid, best.d === 1 ? 1 : 2);
    return { next: best.c, mode: 'corridor', path: this.tracePath(best.c, next, sim) };
  }

  private tracePath(start: Cell, next: Int32Array, sim: SimState): Cell[] {
    const out = [start];
    let c = start;
    for (let i = 0; i < 400 && !sim.apples.has(c) && next[c] >= 0; i++) {
      c = next[c];
      out.push(c);
    }
    return out;
  }

  /** Pontuação estética + exploração + aleatoriedade (nunca afeta segurança). */
  private styleScore(grid: Grid, sim: SimState, c: Cell, prof: Profile, urg: number): number {
    const o = this.opts;
    const dir = grid.direction(sim.snake[0], c);
    const last = this.dirs[this.dirs.length - 1];
    const prev = this.dirs[this.dirs.length - 2];
    const aesthetic = 1 - urg * 0.7; // com fome, estética pesa menos

    const turned = last !== undefined && dir !== last;
    const straight = last !== undefined && dir === last;

    const zig = turned && prev !== undefined && dir === prev && last !== prev ? 1 : 0;
    const rot = turnSign(last, dir);
    const prevRot = turnSign(prev, last);
    const spiral = rot !== 0 && rot === prevRot ? 1 : 0;

    let blocked = 0;
    const nbs = grid.neighbors(c);
    blocked += 4 - nbs.length; // paredes
    for (const nb of nbs) if (sim.snake.includes(nb) && nb !== sim.snake[sim.snake.length - 1]) blocked++;
    const compact = Math.min(blocked, 3) / 3;

    const explore = this.monitor.freshness(c);
    const loop = this.monitor.recentVisits(c);
    // Zigue-zagues, espirais e curvas valem quando o espaço é limitado
    // (encostado em paredes/corpo); em espaço aberto, a reta segura vence.
    const shapeGate = 0.15 + 0.85 * compact;

    return (
      aesthetic *
        (prof.straight * o.straightPreference * (straight ? 1 : 0) +
          (prof.zigzag * o.zigzagIntensity * zig * 1.2 + prof.spiral * o.spiralPreference * spiral) * shapeGate +
          prof.turn * o.turnFrequency * (turned ? 1 : 0) * compact * 0.5) +
      prof.compact * compact +
      (prof.explore + urg * 0.5) * o.explorationPriority * explore -
      loop * 0.3 * o.loopSensitivity +
      // aleatoriedade sutil: desempata opções equivalentes, não força curvas
      o.randomness * (this.rng.next() - 0.5) * 0.5
    );
  }

  // ------------------------------------------------------- B) modo livre

  private freeDecision(grid: Grid, sim: SimState, legal: Cell[]): { next: Cell; mode: AIMode; path: Cell[] } {
    this.counters.freeSteps++;
    const urg = this.monitor.urgency();
    const prof = this.profile(sim, grid);
    const afterOf = new Map<Cell, SimState>();
    const safe: Cell[] = [];
    for (const c of legal) {
      const after = simulateMove(grid, sim, c);
      if (after && isStateSafe(grid, after)) {
        safe.push(c);
        afterOf.set(c, after);
      }
    }
    if (safe.length === 0) return { next: this.maxSpace(grid, sim, legal), mode: 'survival', path: [] };

    // Cauda inalcançável (ex.: corpo compactado numa região): prioridade 1 é
    // sobreviver até o corpo se soltar. Evita crescer e preenche o espaço de
    // forma compacta (encostando em paredes/corpo), sem fragmentar a região,
    // enquanto o reparo do ciclo é tentado a cada poucos passos.
    if (!isTailReachable(grid, sim)) {
      const areaNow = Math.max(1, reachableArea(grid, sim));
      let best = safe[0];
      let bestScore = -Infinity;
      for (const c of safe) {
        const after = afterOf.get(c)!;
        let blockedNb = 4 - grid.neighbors(c).length;
        for (const nb of grid.neighbors(c)) if (after.snake.includes(nb) && nb !== after.snake[0]) blockedNb++;
        const s =
          (reachableArea(grid, after) / areaNow) * 4 +
          Math.min(blockedNb, 3) * 0.8 -
          (isGrowthCell(sim, c) ? 2.5 : 0) -
          this.monitor.recentVisits(c) * 0.3 +
          this.opts.randomness * (this.rng.next() - 0.5) * 0.5;
        if (s > bestScore) {
          bestScore = s;
          best = c;
        }
      }
      return { next: best, mode: 'tail', path: [best] };
    }

    // Alvos: todas as maçãs; preso em laço/fome alta → maçãs antigas primeiro.
    // Maçã dourada presente: ela é o alvo principal.
    const golden = [...sim.specials].filter(([, v]) => v > 0).map(([c]) => c);
    let goals = golden.length > 0 ? golden : [...sim.apples, ...sim.specials.keys()];
    const stuck = this.monitor.inLoop || urg > 0.6;
    if (stuck && goals.length > 1) {
      goals.sort((a, b) => this.monitor.appleAge(b) - this.monitor.appleAge(a));
      goals = goals.slice(0, Math.max(3, Math.ceil(goals.length / 3)));
    }

    const plans = new Map<Cell, { len: number; path: Cell[] }>();
    for (const c of safe) {
      const after = afterOf.get(c)!;
      let plan: { len: number; path: Cell[] } = { len: Infinity, path: [] };
      if (isTargetCell(sim, c)) plan = { len: 1, path: [c] };
      else {
        const p = aStar(grid, after.snake, EMPTY, goals);
        if (p) {
          const end = simulatePath(grid, after, p);
          if (end && isStateSafe(grid, end)) plan = { len: p.length + 1, path: [c, ...p] };
        }
      }
      plans.set(c, plan);
    }
    const bestLen = Math.min(...safe.map((c) => plans.get(c)!.len));

    if (Number.isFinite(bestLen)) {
      const slack =
        urg > 0.5 || bestLen <= this.opts.nearAppleRadius ? 0 : Math.round(prof.slack * (1.6 - this.opts.applePriority));
      const eligible = safe.filter((c) => plans.get(c)!.len <= bestLen + slack);
      let best = eligible[0];
      let bestScore = -Infinity;
      for (const c of eligible) {
        const s = this.styleScore(grid, sim, c, prof, urg) - 0.35 * (plans.get(c)!.len - bestLen);
        if (s > bestScore) {
          bestScore = s;
          best = c;
        }
      }
      return { next: best, mode: stuck ? 'explore' : 'astar', path: plans.get(best)!.path };
    }

    // Sem rota segura até maçãs: ganhar tempo SEM repetir padrões.
    // Favorece regiões pouco visitadas e a direção das maçãs mais antigas.
    const target = this.monitor.oldestApple();
    let best = safe[0];
    let bestScore = -Infinity;
    for (const c of safe) {
      const after = afterOf.get(c)!;
      const tailD = Math.max(0, distanceToTail(grid, after)) / Math.max(1, after.snake.length);
      const toward = target !== null ? -grid.manhattan(c, target) / grid.width : 0;
      const s =
        tailD * (1 - urg) +
        this.monitor.freshness(c) * (1 + urg) * (0.5 + this.opts.explorationPriority) +
        toward * (0.5 + urg) * this.opts.applePriority -
        this.monitor.recentVisits(c) * 0.4 * (0.5 + this.opts.loopSensitivity) +
        this.opts.randomness * (this.rng.next() - 0.5);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    return { next: best, mode: this.monitor.inLoop ? 'explore' : 'tail', path: [best] };
  }

  private maxSpace(grid: Grid, sim: SimState, legal: Cell[]): Cell {
    let best = legal[0];
    let bestScore = -Infinity;
    for (const c of legal) {
      const after = simulateMove(grid, sim, c);
      if (!after) continue;
      const score = reachableArea(grid, after);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }
}

const EMPTY: ReadonlySet<Cell> = new Set();

/** +1 giro horário, -1 anti-horário, 0 reto/indefinido. */
function turnSign(a: Direction | undefined, b: Direction | undefined): number {
  if (!a || !b || a === b || OPPOSITE[a] === b) return 0;
  return CLOCKWISE[a] === b ? 1 : -1;
}
