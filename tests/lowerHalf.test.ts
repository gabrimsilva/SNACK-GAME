/**
 * Reprodução do problema relatado: cobra grande concentrada na metade
 * inferior do tabuleiro, com diversas maçãs na metade superior. A IA precisa
 * sair da região com segurança, voltar a comer e progredir até a vitória —
 * sem teleporte, sem remover maçãs, sem atravessar o corpo e sem reiniciar.
 */
import { describe, expect, it } from 'vitest';
import type { GameEngine } from '../src/engine/GameEngine';
import type { GameState } from '../src/engine/types';
import { createGameWithAI } from '../src/game';

function lowerHalfScene(engine: GameEngine): void {
  const g = engine.grid;
  const s = engine.getState() as GameState;
  const body: number[] = [];
  // 180 segmentos em serpentina nas linhas 11..19; cabeça em (19,11).
  for (let y = 19; y >= 11; y--) {
    const xs = [...Array(20).keys()];
    for (const x of (19 - y) % 2 === 0 ? xs : xs.reverse()) body.push(g.idx(x, y));
  }
  s.snake = body.reverse();
  s.prevHead = s.snake[0];
  s.apples = new Set();
  s.appleOrigin = new Map();
  s.bombs = new Map();
  s.queue = [];
  for (let i = 0; i < 15; i++) {
    const c = g.idx((i * 7) % 20, (i * 3) % 10); // metade superior (linhas 0..9)
    s.apples.add(c);
    s.appleOrigin.set(c, 'natural');
  }
}

describe('cobra grande presa na metade inferior com maçãs em cima', () => {
  it.each([1, 2, 3])('sai com segurança e volta a comer rapidamente (seed %i)', (seed) => {
    const { engine } = createGameWithAI({ seed, naturalSpawn: false });
    lowerHalfScene(engine);
    const g = engine.grid;
    let eaten = 0;
    let firstEat = -1;
    let reachedTop = false;
    engine.events.on((e) => {
      if (e.type === 'appleEaten') {
        eaten++;
        if (firstEat < 0) firstEat = engine.getState().tick;
      }
    });
    for (let t = 0; t < 1500 && engine.getState().phase === 'running'; t++) {
      engine.step();
      if (g.y(engine.getState().snake[0]) < 10) reachedTop = true;
    }
    expect(engine.getState().phase).toBe('running'); // nenhuma colisão
    expect(reachedTop).toBe(true);
    expect(firstEat).toBeGreaterThan(0);
    expect(firstEat).toBeLessThan(200); // sobreviver primeiro: evita crescer até o corpo de baixo se soltar
    expect(eaten).toBeGreaterThanOrEqual(15); // comeu as maçãs de cima (e as repostas)
  }, 30_000);

  it('progride até a vitória sem colisões (seed 2)', () => {
    const { engine, ai } = createGameWithAI({ seed: 2, naturalSpawn: false });
    lowerHalfScene(engine);
    let steps = 0;
    while (engine.getState().phase === 'running' && steps < 80_000) {
      engine.step();
      steps++;
    }
    expect(engine.getState().endReason).toBe('victory');
    expect(ai.stats.cyclesRepaired).toBeGreaterThan(0); // voltou ao regime seguro
  }, 120_000);
});
