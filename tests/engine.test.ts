import { describe, expect, it } from 'vitest';
import { MAX_TPS, MIN_TPS } from '../src/engine/GameEngine';
import { wouldIsolateTail } from '../src/engine/spawner';
import type { GameEvent } from '../src/engine/types';
import { createGame } from '../src/game';
import { INSTANT, ScriptedBrain, makeEngine, mutable, setScene } from './helpers';

describe('estado inicial', () => {
  it('cria tabuleiro 20x20 com cobra de 3 e uma maçã', () => {
    const e = makeEngine();
    const s = e.getState();
    expect(e.grid.size).toBe(400);
    expect(s.snake).toHaveLength(3);
    expect(s.apples.size).toBe(1);
    expect(s.phase).toBe('running');
    expect(s.snake).not.toContain([...s.apples][0]);
  });
});

describe('colisões', () => {
  it('parede encerra a partida', () => {
    const e = makeEngine();
    const r = e.step('up');
    expect(r.ended).toBe('wall');
    expect(e.getState().phase).toBe('lost');
    expect(e.getState().stats.losses).toBe(1);
  });

  it('corpo encerra a partida', () => {
    const e = makeEngine();
    setScene(e, { snake: [[1, 1], [2, 1], [2, 2], [1, 2], [0, 2]], apples: [[9, 9]] });
    expect(e.step('down').ended).toBe('self');
  });

  it('pode entrar na célula da cauda (ela se move no mesmo passo)', () => {
    const e = makeEngine();
    setScene(e, { snake: [[1, 1], [2, 1], [2, 2], [1, 2]], apples: [[9, 9]] });
    const r = e.step('down');
    expect(r.ended).toBeNull();
    expect(e.getState().snake[0]).toBe(e.grid.idx(1, 2));
  });

  it('não pode entrar na cauda se estiver crescendo', () => {
    const e = makeEngine();
    setScene(e, { snake: [[1, 1], [2, 1], [2, 2], [1, 2]], apples: [[9, 9]] });
    mutable(e).apples.add(e.grid.idx(1, 2)); // cenário artificial: maçã sob a cauda
    expect(e.step('down').ended).toBe('self');
  });

  it('bomba NÃO encerra: é consumida, encolhe, tira pontos e o jogo continua', () => {
    const e = makeEngine();
    setScene(e, {
      snake: [[6, 0], [5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]],
      apples: [[9, 9]],
      bombs: [[7, 0]],
    });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    const r = e.step('right');
    const s = e.getState();
    expect(r.ended).toBeNull();
    expect(s.phase).toBe('running');
    expect(s.bombs.size).toBe(0);
    expect(s.snake).toHaveLength(4); // 7 → anda → -3
    expect(s.roundScore).toBe(-125);
    expect(s.stats.bombsEaten).toBe(1);
    expect(events.find((ev) => ev.type === 'bombEaten')).toMatchObject({ shrink: 3, points: -125 });
  });

  it('bomba respeita o comprimento mínimo', () => {
    const e = makeEngine({ minLength: 3, bombShrink: 10 });
    setScene(e, { snake: [[3, 0], [2, 0], [1, 0], [0, 0]], apples: [[9, 9]], bombs: [[4, 0]] });
    e.step('right');
    expect(e.getState().snake).toHaveLength(3);
  });

  it('retração da cauda é registrada em ordem (animação sem saltos)', () => {
    const e = makeEngine({ bombShrink: 2 });
    setScene(e, { snake: [[5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]], apples: [[9, 9]], bombs: [[6, 0]] });
    e.step('right');
    const s = e.getState();
    // nova cauda (3,0); removidas: (2,0) [mais perto], (1,0), (0,0) [cauda antiga]
    expect(s.snake[s.snake.length - 1]).toBe(e.grid.idx(3, 0));
    expect(s.retracted).toEqual([e.grid.idx(2, 0), e.grid.idx(1, 0), e.grid.idx(0, 0)]);
    expect(s.removedTail).toBe(e.grid.idx(0, 0));
  });

  it('pontuação: maçã soma, bomba subtrai (valores configuráveis)', () => {
    const e = makeEngine({ scorePerApple: 50, bombPenalty: 20 });
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0]], bombs: [[4, 0]] });
    e.step('right');
    expect(e.getState().roundScore).toBe(50);
    e.step('right');
    expect(e.getState().roundScore).toBe(30);
  });

  it('crescimento por maçã é configurável', () => {
    const e = makeEngine({ growthPerApple: 3, minApples: 0 });
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0]] });
    e.step('right');
    e.step('right');
    e.step('right');
    expect(e.getState().snake).toHaveLength(6);
    e.step('right');
    expect(e.getState().snake).toHaveLength(6);
  });
});

describe('crescimento', () => {
  it('cresce ao comer e repõe a maçã mínima', () => {
    const e = makeEngine();
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0]] });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    const r = e.step('right');
    const s = e.getState();
    expect(r.ate).toBe(true);
    expect(s.snake).toHaveLength(4);
    expect(s.removedTail).toBeNull();
    expect(s.roundApples).toBe(1);
    expect(s.stats.applesTotal).toBe(1);
    expect(s.apples.size).toBe(1);
    expect(s.apples.has(e.grid.idx(3, 0))).toBe(false);
    expect(events.some((ev) => ev.type === 'appleEaten')).toBe(true);
  });

  it('mantém o tamanho quando não come', () => {
    const e = makeEngine();
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[9, 9]] });
    e.step('right');
    expect(e.getState().snake).toHaveLength(3);
    expect(e.getState().removedTail).toBe(e.grid.idx(0, 0));
  });
});

describe('geração de itens', () => {
  it('adiciona maçãs e bombas em células livres', () => {
    const e = makeEngine({ seed: 7 });
    e.dispatch({ type: 'ADD_APPLES', count: 30 });
    e.dispatch({ type: 'ADD_BOMBS', count: 30 });
    const s = e.getState();
    expect(s.apples.size).toBe(31);
    expect(s.bombs.size).toBe(30);
    const all = [...s.snake, ...s.apples, ...s.bombs.keys()];
    expect(new Set(all).size).toBe(all.length);
  });

  it('bombas respeitam o raio de segurança da cabeça', () => {
    const e = makeEngine({ seed: 3, bombSafeRadius: 2 });
    e.dispatch({ type: 'ADD_BOMBS', count: 90 });
    const head = e.getState().snake[0];
    for (const b of e.getState().bombs.keys()) {
      expect(e.grid.manhattan(b, head)).toBeGreaterThan(2);
    }
  });

  it('enfileira itens quando não há células livres e drena depois', () => {
    // 3x3 = 9 células; cobra 3 + 1 maçã => 5 livres.
    const e = makeEngine({ width: 3, height: 3, seed: 1 });
    e.dispatch({ type: 'ADD_APPLES', count: 300 });
    const s = e.getState();
    expect(s.apples.size).toBe(6);
    expect(s.queue.filter((k) => k === 'apple')).toHaveLength(295);
    const livres = 9 - s.snake.length - s.apples.size - s.bombs.size;
    expect(livres).toBe(0);
  });

  it('bomba sem célula válida fica na fila', () => {
    const e = makeEngine({ width: 3, height: 3, bombSafeRadius: 10 });
    e.dispatch({ type: 'ADD_BOMBS', count: 2 });
    expect(e.getState().bombs.size).toBe(0);
    expect(e.getState().queue).toEqual(['bomb', 'bomb']);
  });

  it('regra justa: bomba nunca isola a cabeça da cauda', () => {
    // Cobra em "U" num 4x3: (1,1) é o único acesso da cabeça à cauda.
    const e = makeEngine({ width: 4, height: 3, bombSafeRadius: 0, fairBombs: true });
    setScene(e, {
      snake: [[0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [2, 1]],
      apples: [[3, 2]],
      bombs: [[0, 2]],
    });
    e.dispatch({ type: 'ADD_BOMBS', count: 3 });
    expect(e.getState().bombs.has(e.grid.idx(1, 1))).toBe(false);
    expect(wouldIsolateTail(e.getState() as never, e.grid, e.grid.idx(1, 1))).toBe(true);
  });

  it('bombas expiram após o tempo de vida', () => {
    const e = makeEngine({ bombLifetimeTicks: 2 }, new ScriptedBrain(['down', 'down', 'down']));
    setScene(e, { snake: [[0, 0]], apples: [[19, 19]] });
    mutable(e).bombs.set(e.grid.idx(10, 10), { cell: e.grid.idx(10, 10), ttl: 2, origin: 'gift' });
    e.step();
    expect(e.getState().bombs.size).toBe(1);
    e.step();
    expect(e.getState().bombs.size).toBe(0);
  });
});

describe('vitória e reinício', () => {
  it('vence ao preencher todas as células', () => {
    const e = makeEngine({ width: 2, height: 2, initialLength: 2 });
    setScene(e, { snake: [[1, 1], [1, 0], [0, 0]], apples: [[0, 1]] });
    const r = e.step('left');
    expect(r.ended).toBe('victory');
    expect(e.getState().phase).toBe('won');
    expect(e.getState().stats.wins).toBe(1);
  });

  it('vence quando cobra + bombas ocupam todo o tabuleiro', () => {
    const e = makeEngine({ width: 2, height: 2 });
    setScene(e, { snake: [[1, 1], [1, 0]], apples: [[0, 1]], bombs: [[0, 0]] });
    expect(e.step('left').ended).toBe('victory');
  });

  it('reinicia automaticamente e preserva estatísticas', () => {
    const e = makeEngine({ endHoldMs: 500 });
    e.step('up');
    expect(e.getState().phase).toBe('lost');
    e.update(400);
    expect(e.getState().phase).toBe('lost');
    e.update(200);
    const s = e.getState();
    expect(s.phase).toBe('running');
    expect(s.snake).toHaveLength(3);
    expect(s.stats.losses).toBe(1);
    expect(s.stats.rounds).toBe(2);
  });

  it('declara partida travada após muitos passos sem comer', () => {
    const e = makeEngine({ stallLimitTicks: 4 }, new ScriptedBrain(['down', 'right', 'up', 'left']));
    setScene(e, { snake: [[0, 0]], apples: [[19, 19]] });
    let r;
    for (let i = 0; i < 4; i++) r = e.step();
    expect(r!.ended).toBe('stalled');
  });
});

describe('tempo e velocidade', () => {
  it('update executa passos conforme a velocidade e conta o tempo', () => {
    const e = createGame({ ...INSTANT, ticksPerSecond: 10, seed: 2 });
    e.update(1000);
    expect(e.getState().tick).toBe(10);
    expect(e.getState().roundTimeMs).toBe(1000);
  });

  it('velocidade é limitada', () => {
    const e = makeEngine();
    e.dispatch({ type: 'SET_SPEED', ticksPerSecond: 9999 });
    expect(e.getConfig().ticksPerSecond).toBe(MAX_TPS);
    e.dispatch({ type: 'SET_SPEED', ticksPerSecond: 0 });
    expect(e.getConfig().ticksPerSecond).toBe(MIN_TPS);
  });

  it('pausa congela a simulação', () => {
    const e = createGame({ ...INSTANT, ticksPerSecond: 10 });
    e.dispatch({ type: 'PAUSE' });
    e.update(1000);
    expect(e.getState().tick).toBe(0);
    e.dispatch({ type: 'RESUME' });
    e.update(500);
    expect(e.getState().tick).toBe(5);
  });
});
