import type { Grid } from '../engine/grid';
import type { Cell } from '../engine/types';
import { cycleFromOrder, type HamiltonianCycle } from './hamiltonian';

/**
 * "Reparo de ciclo": procura um caminho Hamiltoniano pelas células livres
 * que vá da cabeça até a cauda. Corpo (cauda→cabeça) + esse caminho formam
 * um ciclo Hamiltoniano no qual o corpo atual já está ORDENADO — o que
 * devolve a cobrinha ao regime de corredor seguro (sem colisões) a partir
 * de qualquer configuração, sem teleporte nem atalhos artificiais.
 *
 * Busca em profundidade com heurística de Warnsdorff (menos saídas primeiro),
 * poda de becos sem saída e de desconexão, limitada por `budget` nós.
 */
export function exactRepair(
  grid: Grid,
  snake: readonly Cell[],
  budget: number,
  random: () => number,
): HamiltonianCycle | null {
  const len = snake.length;
  if (len < 2) return null;
  const size = grid.size;
  const head = snake[0];
  const tail = snake[len - 1];
  const freeCount = size - len;

  const blocked = new Uint8Array(size);
  for (const c of snake) blocked[c] = 1;

  if (freeCount === 0) {
    return grid.manhattan(head, tail) === 1 ? cycleFromOrder(grid, [...snake].reverse()) : null;
  }

  // Paridade (grade bipartida): o caminho cabeça→livres→cauda alterna cores.
  let black = 0;
  for (let i = 0; i < size; i++) if (!blocked[i] && (grid.x(i) + grid.y(i)) % 2 === 0) black++;
  const color = (c: Cell) => (grid.x(c) + grid.y(c)) % 2;
  // Sequência livre f1..fk: f1 tem cor oposta à cabeça e fk cor oposta à cauda.
  const firstColor = 1 - color(head);
  const lastColor = 1 - color(tail);
  const expectBlack = Math.ceil(freeCount / 2) * (firstColor === 0 ? 1 : 0) + Math.floor(freeCount / 2) * (firstColor === 0 ? 0 : 1);
  if (black !== expectBlack) return null;
  if (freeCount % 2 === 1 ? firstColor !== lastColor : firstColor === lastColor) return null;

  const tailAdj = new Uint8Array(size);
  for (const n of grid.neighbors(tail)) if (!blocked[n]) tailAdj[n] = 1;
  if (!grid.neighbors(tail).some((n) => !blocked[n])) return null;

  const visited = new Uint8Array(size);
  const path: Cell[] = [];
  let nodes = 0;

  // Grau disponível: vizinhos livres não visitados (+1 se vizinho da cauda: pode terminar ali).
  const avail = (c: Cell): number => {
    let d = 0;
    for (const n of grid.neighbors(c)) if (!blocked[n] && !visited[n]) d++;
    return d;
  };

  const connectedOk = (from: Cell, remaining: number): boolean => {
    // Todas as livres não visitadas devem ser alcançáveis a partir de `from`
    // e a região deve tocar a cauda.
    const seen = new Uint8Array(size);
    const stack: Cell[] = [];
    let count = 0;
    let touchesTail = false;
    for (const n of grid.neighbors(from)) {
      if (!blocked[n] && !visited[n] && !seen[n]) {
        seen[n] = 1;
        stack.push(n);
      }
    }
    while (stack.length > 0) {
      const c = stack.pop()!;
      count++;
      if (tailAdj[c]) touchesTail = true;
      for (const n of grid.neighbors(c)) {
        if (!blocked[n] && !visited[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    return count === remaining && (remaining === 0 || touchesTail);
  };

  const dfs = (cur: Cell, remaining: number): boolean => {
    if (remaining === 0) return tailAdj[cur] === 1;
    if (++nodes > budget) return false;
    if (remaining % 12 === 0 && !connectedOk(cur, remaining)) return false;

    const opts: Array<{ c: Cell; deg: number; r: number }> = [];
    for (const n of grid.neighbors(cur)) {
      if (blocked[n] || visited[n]) continue;
      opts.push({ c: n, deg: avail(n), r: random() });
    }
    if (opts.length === 0) return false;

    // Beco sem saída forçado: uma célula vizinha com grau 0 precisa ser a próxima
    // (e só é válida se for a última e tocar a cauda).
    opts.sort((a, b) => a.deg - b.deg || a.r - b.r);
    for (const o of opts) {
      visited[o.c] = 1;
      path.push(o.c);
      // Poda local: algum vizinho não visitado de `cur` ficou isolado?
      let dead = false;
      for (const n of grid.neighbors(cur)) {
        if (n === o.c || blocked[n] || visited[n]) continue;
        if (avail(n) === 0 && !(remaining - 1 === 1 && tailAdj[n])) {
          dead = true;
          break;
        }
      }
      if (!dead && dfs(o.c, remaining - 1)) return true;
      visited[o.c] = 0;
      path.pop();
      if (nodes > budget) return false;
    }
    return false;
  };

  if (!dfs(head, freeCount)) return null;
  const order = [...snake].reverse().concat(path);
  return cycleFromOrder(grid, order);
}

/**
 * Reparo flexível e consciente do tempo.
 *
 * Constrói um caminho P pelas células livres, da cabeça até uma célula vizinha
 * de um segmento b_j do corpo (de preferência a própria cauda), passando por
 * maçãs (waypoints), e o "infla" (cada aresta u→v vira u→a→b→v quando a,b são
 * livres e paralelas — inclusive arestas do corpo, criando vãos ordenados).
 * O ciclo resultante é [b_j … cabeça, P…]: os segmentos depois de b_j ficam
 * FORA do ciclo e vão se soltar. É aceito apenas se P for longo o bastante
 * para que b_j esteja livre quando a cabeça chegar:
 *     |P| ≥ (segmentos de saída) + crescimento + maçãs em P + folga.
 * O ciclo pode ser parcial (cobre só parte do tabuleiro); é reconstruído
 * periodicamente até cobrir tudo. Com poucas células livres tenta a busca exata.
 */
export function repairCycle(
  grid: Grid,
  snake: readonly Cell[],
  budget: number,
  random: () => number,
  waypoints: readonly Cell[] = [],
  growth = 0,
  apples: ReadonlySet<Cell> = new Set(),
): HamiltonianCycle | null {
  const len = snake.length;
  if (len < 2) return null;
  const size = grid.size;
  const freeCount = size - len;
  if (freeCount <= 80 && growth === 0) {
    const exact = exactRepair(grid, snake, budget, random);
    if (exact) return exact;
  }
  const head = snake[0];
  const index = new Int32Array(size).fill(-1);
  for (let i = 0; i < len; i++) index[snake[i]] = i;

  // Candidatos de fechamento: segmento b_j (j ≥ 2) vizinho de uma célula livre
  // alcançável. Preferência pelo maior j (menos segmentos de saída).
  const reach = new Uint8Array(size);
  const st: Cell[] = [head];
  reach[head] = 1;
  const closers = new Set<number>();
  while (st.length > 0) {
    const c = st.pop()!;
    for (const n of grid.neighbors(c)) {
      if (reach[n]) continue;
      if (index[n] >= 0) {
        if (index[n] >= 2 && c !== head) closers.add(index[n]);
        continue;
      }
      reach[n] = 1;
      st.push(n);
    }
  }
  const js = [...closers].sort((a, b) => b - a).slice(0, 5);
  for (const j of js) {
    // Tempo apertado (há segmentos de saída): primeiro tenta um trajeto que
    // deixa as maçãs fora do ciclo — sem crescer, o corpo se solta a tempo.
    if (j < len - 1) {
      const lean = buildWithCloser(grid, snake, j, random, [], growth, apples, true);
      if (lean) return lean;
    }
    const cyc = buildWithCloser(grid, snake, j, random, waypoints, growth, apples, false);
    if (cyc) return cyc;
  }
  return null;
}

function buildWithCloser(
  grid: Grid,
  snake: readonly Cell[],
  j: number,
  random: () => number,
  waypoints: readonly Cell[],
  growth: number,
  apples: ReadonlySet<Cell>,
  avoidApples: boolean,
): HamiltonianCycle | null {
  const size = grid.size;
  const len = snake.length;
  const head = snake[0];
  const closer = snake[j];
  const outgoing = len - 1 - j;
  const blocked = new Uint8Array(size);
  for (let i = 0; i < len; i++) blocked[snake[i]] = 1;
  if (avoidApples) for (const a of apples) blocked[a] = 1;
  const used = new Uint8Array(size);

  const bfs = (from: Cell, isGoal: (c: Cell) => boolean): Cell[] | null => {
    const prev = new Int32Array(size).fill(-2);
    const queue = new Int32Array(size);
    let qh = 0;
    let qt = 0;
    queue[qt++] = from;
    prev[from] = -1;
    while (qh < qt) {
      const c = queue[qh++];
      // Prefere seguir na mesma direção (trajetos com menos curvas).
      const p = prev[c];
      const nbs = [...grid.neighbors(c)].sort(() => random() - 0.5);
      if (p >= 0) {
        const straight = c + (c - p);
        nbs.sort((x, y) => (y === straight ? 1 : 0) - (x === straight ? 1 : 0));
      }
      for (const n of nbs) {
        if (blocked[n] || used[n] || prev[n] !== -2) continue;
        prev[n] = c;
        if (isGoal(n)) {
          const seg: Cell[] = [];
          for (let k = n; k !== from; k = prev[k]) seg.push(k);
          return seg.reverse();
        }
        queue[qt++] = n;
      }
    }
    return null;
  };
  const closerNbs = new Set(grid.neighbors(closer));
  const isEnd = (c: Cell) => closerNbs.has(c);

  const path: Cell[] = [];
  let cur = head;
  for (const w of waypoints) {
    if (blocked[w] || used[w]) continue;
    const seg = bfs(cur, (c) => c === w);
    if (!seg) continue;
    for (const c of seg) used[c] = 1;
    if (!bfs(w, isEnd)) {
      for (const c of seg) used[c] = 0;
      continue;
    }
    path.push(...seg);
    cur = w;
  }
  const last = isEnd(cur) && cur !== head ? [] : bfs(cur, isEnd);
  if (!last) return null;
  for (const c of last) used[c] = 1;
  path.push(...last);
  if (path.length === 0) return null;

  // Inflar o ciclo [b_j … cabeça, P…] (arestas do corpo também).
  let seq: Cell[] = [];
  for (let i = j; i >= 0; i--) seq.push(snake[i]);
  seq = seq.concat(path);
  const inCycle = new Uint8Array(size);
  for (const c of seq) inCycle[c] = 1;
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 400) {
    changed = false;
    const out: Cell[] = [];
    for (let i = 0; i < seq.length; i++) {
      const u = seq[i];
      const v = seq[(i + 1) % seq.length];
      out.push(u);
      const dx = grid.x(v) - grid.x(u);
      const perps: Array<[number, number]> = dx !== 0 ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]];
      if (random() < 0.5) perps.reverse();
      for (const [px, py] of perps) {
        const ax = grid.x(u) + px;
        const ay = grid.y(u) + py;
        const bx = grid.x(v) + px;
        const by = grid.y(v) + py;
        if (!grid.inBounds(ax, ay) || !grid.inBounds(bx, by)) continue;
        const a = grid.idx(ax, ay);
        const b = grid.idx(bx, by);
        if (blocked[a] || blocked[b] || inCycle[a] || inCycle[b]) continue;
        inCycle[a] = 1;
        inCycle[b] = 1;
        out.push(a, b);
        changed = true;
        break;
      }
    }
    seq = out;
  }

  // Condição temporal: células à frente da cabeça até voltar a b_j.
  const h = seq.indexOf(head);
  const forward = seq.length - h - 1;
  let applesAhead = 0;
  for (let i = h + 1; i < seq.length; i++) if (apples.has(seq[i])) applesAhead++;
  if (outgoing > 0 && forward < outgoing + growth + applesAhead + 2) return null;
  return cycleFromOrder(grid, seq);
}
