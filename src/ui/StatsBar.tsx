import type { HudSnapshot } from './useGameEngine';

export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Card em uma linha: rótulo (com complemento) à esquerda e valor à direita. */
function Card({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent: string }) {
  return (
    <div className="flex flex-1 items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-1.5 shadow-lg backdrop-blur">
      <span className="flex flex-col whitespace-nowrap text-[15px] font-semibold uppercase leading-[1.1] tracking-[0.12em] text-white/55">
        {label}
        {sub && <span className="normal-case tracking-normal text-white/35 tabular-nums">{sub}</span>}
      </span>
      <span className={`text-[34px] font-black leading-none tabular-nums ${accent}`}>{value}</span>
    </div>
  );
}

/** `pending`: itens de presentes ainda na fila de inserção (entram aos poucos). */
export function StatsBar({ hud, pending }: { hud: HudSnapshot; pending?: { apples: number; bombs: number } }) {
  const fill = Math.round((hud.length / hud.boardSize) * 100);
  const qa = hud.queuedApples + (pending?.apples ?? 0);
  const qb = hud.queuedBombs + (pending?.bombs ?? 0);
  return (
    <div className="flex flex-col gap-2">
      {/* Uma linha: ocupação do tabuleiro + os quatro indicadores. */}
      <div className="flex gap-2.5">
        <Card label="Tabuleiro" value={`${fill}%`} sub={`🐍 ${hud.length}/${hud.boardSize}`} accent="text-amber-300" />
        <Card label="Vitórias" value={String(hud.wins)} accent="text-emerald-400" />
        <Card label="Tempo" value={formatTime(hud.timeMs)} sub={`#${hud.round}`} accent="text-amber-300" />
        {/* Itens ATIVOS no tabuleiro agora (não a pontuação) */}
        <Card label="Maçãs" value={String(hud.apples)} sub="no campo" accent="text-red-400" />
        <Card label="Bombas" value={String(hud.bombs)} sub="no campo" accent="text-orange-300" />
      </div>
      <div className="flex items-center gap-2.5 whitespace-nowrap text-[16px] text-white/60">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-[width] duration-200"
            style={{ width: `${fill}%` }}
          />
        </div>
        {/* Itens pedidos pelo chat (origem "gift" no motor = item vindo de espectadores). */}
        {hud.giftApples + hud.giftBombs > 0 && (
          <Chip>
            💬 🍎{hud.giftApples} 💣{hud.giftBombs}
          </Chip>
        )}
        {qa + qb > 0 && (
          <Chip>
            ⏳ fila 🍎{qa} 💣{qb}
          </Chip>
        )}
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-0.5">{children}</span>;
}
