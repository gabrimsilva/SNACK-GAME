import { GameEngine } from '../src/engine/GameEngine';
import type {
  AIDecision,
  Direction,
  GameConfig,
  GameState,
  ItemOrigin,
  SnakeBrain,
} from '../src/engine/types';

/** Fluxo instantâneo (sem GET READY / contagem / painel) para testes. */
export const INSTANT: Partial<GameConfig> = {
  readyMs: 0,
  countdownFrom: 0,
  countdownStepMs: 0,
  goMs: 0,
  endHoldMs: 0,
  resultsMs: 0,
  restartingMs: 0,
};

/** Cérebro roteirizado: devolve direções de uma lista (repete a última). */
export class ScriptedBrain implements SnakeBrain {
  private i = 0;
  constructor(private readonly dirs: Direction[] = ['right']) {}
  decide(): AIDecision {
    const d = this.dirs[Math.min(this.i++, this.dirs.length - 1)];
    return { direction: d, mode: 'none', path: [] };
  }
}

export function makeEngine(config: Partial<GameConfig> = {}, brain: SnakeBrain = new ScriptedBrain()) {
  // Geração natural desligada por padrão: cenários com contagens exatas.
  return new GameEngine({ ...INSTANT, naturalSpawn: false, specialEventsEnabled: false, ...config }, brain);
}

/** Acesso mutável ao estado, apenas para montar cenários de teste. */
export function mutable(engine: GameEngine): GameState {
  return engine.getState() as GameState;
}

/** Converte coordenadas (x,y) em índices. */
export function cells(engine: GameEngine, coords: Array<[number, number]>): number[] {
  return coords.map(([x, y]) => engine.grid.idx(x, y));
}

export function setScene(
  engine: GameEngine,
  scene: {
    snake: Array<[number, number]>;
    apples?: Array<[number, number]>;
    bombs?: Array<[number, number]>;
    origin?: ItemOrigin;
  },
): void {
  const s = mutable(engine);
  const origin = scene.origin ?? 'natural';
  s.snake = cells(engine, scene.snake);
  s.prevHead = s.snake[0];
  s.apples = new Set(cells(engine, scene.apples ?? []));
  s.appleOrigin = new Map([...s.apples].map((c) => [c, origin]));
  s.bombs = new Map(
    cells(engine, scene.bombs ?? []).map((c) => [c, { cell: c, ttl: Infinity, origin }]),
  );
  s.queue = [];
}
