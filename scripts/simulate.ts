/**
 * Relatório de simulação (padrão: 100 partidas 20x20 por cenário).
 * Uso: npm run sim   |   GAMES=200 npm run sim   |   SCENARIO=0 npm run sim
 */
import { runGame, summarize, type SimOptions } from './simLib';

const GAMES = Number(process.env.GAMES ?? 100);
const scenarios: Array<[string, SimOptions]> = [
  ['padrão (distribuição natural)', {}],
  [
    '+30 maçãs e +3 bombas (presentes) a cada 150 passos',
    {
      onTick: (e, t) => {
        if (t % 150 === 0) {
          e.dispatch({ type: 'ADD_APPLES', count: 30 });
          e.dispatch({ type: 'ADD_BOMBS', count: 3 });
        }
      },
    },
  ],
  [
    '+30 bombas (presentes) a cada 300 passos (teto 20.000 passos: o encolhimento supera o crescimento)',
    {
      maxSteps: 20_000,
      onTick: (e, t) => {
        if (t % 300 === 0) e.dispatch({ type: 'ADD_BOMBS', count: 30 });
      },
    },
  ],
];
const only = process.env.SCENARIO ? Number(process.env.SCENARIO) : -1;

scenarios.forEach(([name, opts], idx) => {
  if (only >= 0 && only !== idx) return;
  const t0 = performance.now();
  const games = Array.from({ length: GAMES }, (_, i) => runGame(i + 1, opts));
  const s = summarize(games);
  const sec = (performance.now() - t0) / 1000;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  console.log(`\n=== ${name} — ${s.games} partidas (${sec.toFixed(1)} s)`);
  console.log(
    `vitórias ${s.wins}/${s.games} (${pct(s.winRate)}) | colisões ${s.collisions} | travadas ${s.stalls} | timeout ${s.timeouts}`,
  );
  console.log(
    `maçãs/partida ${s.avgApples.toFixed(1)} | bombas/partida ${s.avgBombs.toFixed(1)} | especiais/partida ${s.avgSpecials.toFixed(2)} | passos ${Math.round(s.avgSteps)} (≈${s.avgMinutesAt12tps.toFixed(1)} min a 12 p/s)`,
  );
  console.log(
    `maior tempo sem maçã ${s.maxHunger} passos | curvas ${pct(s.avgTurnRate)} dos passos | variedade ${pct(s.avgVariety)} | cobertura ${pct(s.avgCoverage)}`,
  );
  console.log(
    `ciclo estrito ${pct(s.avgStrictCycle)} das decisões | laços detectados ${s.loopsDetected} / recuperados ${s.loopsRecovered}`,
  );
  console.log(`passos por fase ${JSON.stringify(s.phaseSteps)} | mortes por fase ${JSON.stringify(s.phaseDeaths)}`);
  for (const f of s.failures.slice(0, 10)) {
    console.log(
      `  falha seed ${f.seed}: ${f.result} com tamanho ${f.finalLength} após ${f.steps} passos; modos ${JSON.stringify(f.modes)}`,
    );
  }
});
