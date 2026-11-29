import { SnakeAI, type SnakeAIOptions } from './ai/SnakeAI';
import { GameEngine } from './engine/GameEngine';
import type { GameConfig } from './engine/types';

/** Ponto de composição: une motor + IA. Nenhum dos dois conhece o outro diretamente. */
export function createGame(config: Partial<GameConfig> = {}, ai: Partial<SnakeAIOptions> = {}) {
  return createGameWithAI(config, ai).engine;
}

/** Variante que também expõe a IA (métricas, testes). */
export function createGameWithAI(config: Partial<GameConfig> = {}, ai: Partial<SnakeAIOptions> = {}) {
  const brain = new SnakeAI({ seed: ((config.seed ?? 1) ^ 0x5eed) >>> 0, ...ai });
  return { engine: new GameEngine(config, brain), ai: brain };
}
