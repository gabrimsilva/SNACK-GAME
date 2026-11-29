import { createGameWithAI } from '../src/game';
import { INSTANT_FLOW } from './simLib';
/**
 * Mede quantas vezes a cobra passa a até 2 células de uma maçã e se afasta
 * sem comê-la ("maçãs deixadas de lado"), além de vitórias e duração.
 */
export function measureRaw(ai: object, seeds = [1, 2, 3, 4, 5, 6, 7, 8], cfg: object = {}) {
  let misses = 0, steps = 0, apples = 0, wins = 0, collisions = 0;
  for (const seed of seeds) {
    const { engine: e } = createGameWithAI({ seed, ...INSTANT_FLOW, ...cfg }, ai);
    e.update(1);
    const g = e.grid;
    // maçã a ≤2 da cabeça e, 4 passos depois, ainda lá e a cabeça mais longe = "passou do lado"
    const watch: Array<{ apple: number; t: number; d: number }> = [];
    for (let i = 0; i < 400000 && e.getState().phase === 'running'; i++) {
      const t0 = e.getState().tick;
      e.update(1000 / 12);
      const s = e.getState();
      if (s.tick === t0) continue;
      const head = s.snake[0];
      for (const a of s.apples) {
        const d = g.manhattan(head, a);
        if (d <= 2 && !watch.some((w) => w.apple === a)) watch.push({ apple: a, t: s.tick, d });
      }
      for (let k = watch.length - 1; k >= 0; k--) {
        const w = watch[k];
        if (!s.apples.has(w.apple)) { watch.splice(k, 1); continue; }
        if (s.tick - w.t >= 4) { if (g.manhattan(head, w.apple) > w.d) misses++; watch.splice(k, 1); }
      }
    }
    const s = e.getState();
    steps += s.tick; apples += s.roundApples;
    if (s.endReason === 'victory') wins++; else if (s.endReason === 'wall' || s.endReason === 'self') collisions++;
  }
  const n = seeds.length;
  return { wins, collisions, n, minutes: steps / n / 12 / 60, stepsPerApple: steps / apples, missesPerGame: misses / n };
}

export function measure(ai: object, seeds = [1, 2, 3, 4, 5, 6, 7, 8], cfg: object = {}): string {
  const r = measureRaw(ai, seeds, cfg);
  const { wins, collisions, n } = r;
  const steps = r.minutes * n * 12 * 60;
  const apples = steps / r.stepsPerApple;
  const misses = r.missesPerGame * n;
  return `vitórias ${wins}/${n} colisões ${collisions} | ${(steps / n / 12 / 60).toFixed(1)} min | passos/maçã ${(steps / apples).toFixed(1)} | maçãs deixadas de lado por partida ${(misses / n).toFixed(0)}`;
}

/**
 * Gera uma maçã dourada no passo `atTick` de cada partida e mede quantos
 * passos a cobra leva até comê-la (e quantas maçãs comuns come antes).
 */
export function chaseFixed(ai: object, seeds: number[], atTick: number) {
  let total = 0, n = 0, before = 0, manh = 0;
  for (const seed of seeds) {
    const { engine: e } = createGameWithAI({ seed, ...INSTANT_FLOW, specialIntervalMs: 10_000_000 }, ai);
    e.update(1);
    while (e.getState().tick < atTick && e.getState().phase === 'running') e.update(1000 / 12);
    let at = -1, eaten = 0, done = false;
    e.events.on((ev) => {
      if (ev.type === 'specialSpawned') { at = e.getState().tick; manh += e.grid.manhattan(e.getState().snake[0], ev.cell); }
      if (ev.type === 'appleEaten' && at >= 0 && !done) eaten++;
      if (ev.type === 'specialConsumed' && !done) { total += e.getState().tick - at; before += eaten; n++; done = true; }
    });
    e.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' });
    for (let i = 0; i < 5000 && !done && e.getState().phase === 'running'; i++) e.update(1000 / 12);
  }
  return { steps: total / n, before: before / n, n, manh: manh / n };
}
