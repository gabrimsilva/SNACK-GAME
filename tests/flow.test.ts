import { describe, expect, it } from 'vitest';
import type { FlowState, GameEvent } from '../src/engine/types';
import { createGame } from '../src/game';
import { buildRoundResults } from '../src/integration/roundResults';
import { SupporterTracker } from '../src/integration/supporters';
import { ScriptedBrain, makeEngine, mutable, setScene } from './helpers';
import { GameEngine } from '../src/engine/GameEngine';

const FLOW = {
  readyMs: 1400,
  countdownFrom: 3,
  countdownStepMs: 800,
  goMs: 600,
  endHoldMs: 2500,
  resultsMs: 8000,
  restartingMs: 400,
};

/** Avança o relógio em blocos (o motor limita cada update a 1 s). */
function advance(e: GameEngine, ms: number) {
  while (ms > 0) {
    const d = Math.min(ms, 1000);
    e.update(d);
    ms -= d;
  }
}

function engineWithFlow(extra = {}) {
  return new GameEngine(
    { ...FLOW, naturalSpawn: false, specialEventsEnabled: false, width: 4, height: 4, ...extra },
    new ScriptedBrain(['down']),
  );
}

function record(e: GameEngine) {
  const flows: FlowState[] = [];
  const ticks: number[] = [];
  const events: GameEvent[] = [];
  e.events.on((ev) => {
    events.push(ev);
    if (ev.type === 'flowChanged') flows.push(ev.to);
    if (ev.type === 'countdownTick') ticks.push(ev.value);
  });
  return { flows, ticks, events };
}

/** Coloca o jogo a um passo da vitória (tabuleiro 4x4). */
function nearVictory(e: GameEngine) {
  // Caminho contíguo de 15 células; cabeça em (0,1); última célula livre (0,2) com maçã.
  setScene(e, {
    snake: [[0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [2, 1], [1, 1], [1, 2], [2, 2], [3, 2], [3, 3], [2, 3], [1, 3], [0, 3]],
    apples: [[0, 2]],
  });
}

describe('máquina de estados da partida', () => {
  it('READY → COUNTDOWN (3, 2, 1, GO!) → PLAYING; só se move após o GO', () => {
    const e = engineWithFlow();
    const { flows, ticks } = record(e);
    expect(e.getState().flow).toBe('READY');
    e.update(1000);
    expect(e.getState().flow).toBe('READY');
    e.update(500);
    expect(e.getState().flow).toBe('COUNTDOWN');
    expect(e.countdownValue()).toBe(3);
    e.update(800);
    expect(e.countdownValue()).toBe(2);
    e.update(800);
    expect(e.countdownValue()).toBe(1);
    e.update(800);
    expect(e.countdownValue()).toBe(0); // GO!
    expect(e.getState().tick).toBe(0); // nada se moveu ainda
    expect(e.getState().roundTimeMs).toBe(0);
    e.update(600);
    expect(e.getState().flow).toBe('PLAYING');
    e.update(200);
    expect(e.getState().tick).toBeGreaterThan(0);
    expect(ticks).toEqual([3, 2, 1, 0]);
    expect(flows).toEqual(['COUNTDOWN', 'PLAYING']);
  });

  it('vitória: incrementa vitórias, congela o cronômetro e preserva o tabuleiro', () => {
    const e = engineWithFlow({ ...{ readyMs: 0, countdownFrom: 0, goMs: 0 } });
    e.update(1);
    expect(e.getState().flow).toBe('PLAYING');
    nearVictory(e);
    const t0 = e.getState().roundTimeMs;
    expect(e.step('down').ended).toBe('victory');
    const s = e.getState();
    expect(s.flow).toBe('VICTORY');
    expect(s.stats.wins).toBe(1);
    e.update(1000);
    expect(e.getState().roundTimeMs).toBe(t0); // cronômetro finalizado
    expect(e.getState().snake).toHaveLength(16); // tabuleiro preenchido preservado
    advance(e, 1600);
    expect(e.getState().flow).toBe('RESULTS');
    expect(e.getState().snake).toHaveLength(16);
    expect(e.flowRemainingMs()).toBeGreaterThan(7000);
  });

  it('RESULTS conta 8 s e reinicia automaticamente preservando os contadores', () => {
    const e = engineWithFlow({ readyMs: 0, countdownFrom: 0, goMs: 0 });
    e.update(1);
    nearVictory(e);
    e.step('down');
    const { flows } = record(e);
    advance(e, 2500); // VICTORY → RESULTS
    for (let i = 0; i < 80; i++) e.update(100); // 8 s
    e.update(400); // RESTARTING → READY
    e.update(1); // READY (0) → COUNTDOWN (0) → PLAYING
    expect(flows).toEqual(['RESULTS', 'RESTARTING', 'READY', 'COUNTDOWN', 'PLAYING']);
    const s = e.getState();
    expect(s.stats.wins).toBe(1);
    expect(s.stats.rounds).toBe(2);
    expect(s.snake).toHaveLength(3); // nova cobra pequena
    expect(s.roundTimeMs).toBeLessThanOrEqual(1); // cronômetro reiniciado (1 ms já jogado)
    expect(s.phase).toBe('running');
  });

  it('botão "próxima rodada" pula o restante do painel', () => {
    const e = engineWithFlow({ readyMs: 0, countdownFrom: 0, goMs: 0 });
    e.update(1);
    nearVictory(e);
    e.step('down');
    advance(e, 2500);
    expect(e.getState().flow).toBe('RESULTS');
    e.dispatch({ type: 'SKIP_RESULTS' });
    expect(e.getState().flow).toBe('RESTARTING');
    expect(e.getState().stats.rounds).toBe(2);
    // ignorado fora do fim de partida
    e.update(400);
    e.dispatch({ type: 'SKIP_RESULTS' });
    expect(e.getState().stats.rounds).toBe(2);
  });

  it('derrota: DEFEAT → RESULTS → RESTARTING; contadores acumulados', () => {
    const e = makeEngine({ endHoldMs: 100, resultsMs: 200 }, new ScriptedBrain(['up']));
    e.update(1);
    e.update(100); // bate na parede
    expect(e.getState().flow).toBe('DEFEAT');
    expect(e.getState().stats.losses).toBe(1);
    e.update(100);
    expect(e.getState().flow).toBe('RESULTS');
    e.update(200);
    expect(e.getState().stats.rounds).toBe(2);
    expect(e.getState().stats.losses).toBe(1);
  });

  it('sem duplicação: cada transição acontece uma única vez por ciclo', () => {
    const e = createGame({ seed: 4, width: 6, height: 6, readyMs: 50, countdownStepMs: 30, goMs: 30, endHoldMs: 40, resultsMs: 60, restartingMs: 20 });
    const { flows } = record(e);
    for (let i = 0; i < 20_000 && e.getState().stats.rounds < 4; i++) e.update(16);
    // Sequências completas e na ordem certa
    const text = flows.join('>');
    expect(text).not.toMatch(/(COUNTDOWN>COUNTDOWN|PLAYING>PLAYING|RESULTS>RESULTS|READY>READY)/);
    const cycles = flows.filter((f) => f === 'RESTARTING').length;
    expect(cycles).toBeGreaterThanOrEqual(3);
    // 1ª rodada + cada reinício concluído (o laço para logo após o último RESTARTING)
    expect(flows.filter((f) => f === 'PLAYING').length).toBe(cycles);
  });

  it('pausa administrativa congela o fluxo e os temporizadores', () => {
    const e = engineWithFlow();
    e.update(700);
    e.dispatch({ type: 'PAUSE' });
    e.update(5000);
    expect(e.getState().flow).toBe('READY');
    expect(e.getState().flowTimeMs).toBe(700);
    e.dispatch({ type: 'RESUME' });
    e.update(700);
    expect(e.getState().flow).toBe('COUNTDOWN');
  });

  it('nova rodada: tabuleiro limpo e itens distribuídos conforme a configuração', () => {
    const e = createGame({ seed: 9, readyMs: 0, countdownFrom: 0, goMs: 0, endHoldMs: 0, resultsMs: 0, restartingMs: 0 });
    mutable(e).bombs.clear();
    e.dispatch({ type: 'RESTART' });
    const s = e.getState();
    expect(s.snake).toHaveLength(3);
    expect(s.apples.size).toBeGreaterThanOrEqual(40);
    expect(s.bombs.size).toBe(8);
  });
});

describe('painel de resultados', () => {
  it('monta ROUND COMPLETE com tempo, maçãs, bombas e rankings', () => {
    const tracker = new SupporterTracker();
    const u = (n: string, avatarUrl?: string) => ({ userId: n, username: n, displayName: n, avatarUrl });
    tracker.recordCommand('SIMULATED', u('ana', 'x.png'));
    tracker.recordCommand('SIMULATED', u('ana', 'x.png'));
    tracker.recordCommand('SIMULATED', u('bia'));
    tracker.recordLike('SIMULATED', u('caio'), 40);
    tracker.recordLike('SIMULATED', u('bia'), 10);
    const r = buildRoundResults(
      { round: 3, reason: 'victory', timeMs: 312_000, apples: 420, bombs: 31, score: 50_000, length: 400, specials: 1 },
      tracker,
    );
    expect(r.title).toBe('ROUND COMPLETE');
    expect(r.victory).toBe(true);
    expect(r.timeMs).toBe(312_000);
    expect(r.apples).toBe(420);
    expect(r.bombs).toBe(31);
    expect(r.topParticipants.map((e) => e.name)).toEqual(['ana', 'bia']);
    expect(r.topParticipants[0].avatarUrl).toBe('x.png');
    expect(r.topLikes.map((e) => e.name)).toEqual(['caio', 'bia']);
  });

  it('derrota usa outro título; sem eventos os rankings ficam vazios (nada inventado)', () => {
    const r = buildRoundResults(
      { round: 1, reason: 'self', timeMs: 1000, apples: 3, bombs: 0, score: 375, length: 6, specials: 0 },
      new SupporterTracker(),
    );
    expect(r.title).toBe('ROUND OVER');
    expect(r.topParticipants).toEqual([]);
    expect(r.topLikes).toEqual([]);
  });

  it('evento gameOver traz o resumo da rodada', () => {
    const e = makeEngine();
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0]] });
    const events: GameEvent[] = [];
    e.events.on((ev) => events.push(ev));
    e.step('right');
    e.step('up');
    const over = events.find((ev) => ev.type === 'gameOver');
    expect(over).toMatchObject({ apples: 1, bombs: 0, score: 125, reason: 'wall' });
  });
});
