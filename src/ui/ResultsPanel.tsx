import { avatarDataUrl } from '../integration/avatar';
import type { RoundResults } from '../integration/roundResults';
import type { SupporterEntry } from '../integration/supporters';
import { formatTime } from './StatsBar';

interface Props {
  results: RoundResults;
  /** Tempo restante até a próxima partida (ms). */
  remainingMs: number;
  totalMs: number;
  onNext: () => void;
}

function Avatar({ entry, size }: { entry: SupporterEntry; size: number }) {
  return (
    <img
      src={entry.avatarUrl ?? avatarDataUrl(entry.name)}
      alt={entry.name}
      width={size}
      height={size}
      className="shrink-0 rounded-full border-2 border-white/20 object-cover"
      style={{ width: size, height: size }}
    />
  );
}

function Ranking({ title, entries, value }: { title: string; entries: SupporterEntry[]; value: (e: SupporterEntry) => string }) {
  return (
    <div className="flex flex-1 flex-col gap-2 rounded-2xl bg-white/[0.04] p-4">
      <div className="text-[20px] font-bold tracking-[0.2em] text-white/50">{title}</div>
      {entries.length === 0 && <div className="py-3 text-[20px] text-white/30">Sem participantes nesta rodada</div>}
      {entries.map((e, i) => (
        <div key={e.id} className="flex items-center gap-3 text-[22px]">
          <span className="w-6 text-right font-black text-white/40">{i + 1}</span>
          <Avatar entry={e} size={40} />
          <span className="flex-1 truncate font-semibold text-white/85">{e.name}</span>
          <span className="font-bold tabular-nums text-amber-200">{value(e)}</span>
        </div>
      ))}
    </div>
  );
}

/** Painel central de encerramento da rodada (ROUND COMPLETE). */
export function ResultsPanel({ results, remainingMs, totalMs, onNext }: Props) {
  const secs = Math.ceil(remainingMs / 1000);
  const progress = totalMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalMs)) : 0;
  const top = results.topSupporter;
  return (
    <div className="results-in absolute inset-0 flex items-center justify-center rounded-[26px] bg-black/55 p-8 backdrop-blur-[2px]">
      <div className="flex w-full flex-col gap-5 rounded-[28px] border border-amber-300/25 bg-[#0d121c]/95 p-8 shadow-2xl">
        <div className={`text-center text-[64px] font-black leading-none tracking-wide ${results.victory ? 'title-gold' : 'text-rose-300'}`}>
          {results.title}
        </div>
        {results.origin === 'SIMULATED' && (results.topSupporters.length > 0 || results.topLikes.length > 0) && (
          <div className="-mt-2 text-center text-[18px] font-bold tracking-[0.3em] text-sky-300/70">DADOS SIMULADOS</div>
        )}

        <div className="grid grid-cols-3 gap-4">
          <Stat label="Tempo" value={formatTime(results.timeMs)} />
          <Stat label="Maçãs" value={`🍎 ${results.apples}`} />
          <Stat label="Bombas" value={`💣 ${results.bombs}`} />
        </div>

        <div className="flex items-center gap-5 rounded-2xl border border-amber-300/20 bg-amber-400/[0.07] p-4">
          {top ? (
            <>
              <Avatar entry={top} size={84} />
              <div className="flex flex-1 flex-col">
                <span className="text-[18px] font-bold tracking-[0.25em] text-amber-200/70">MAIOR APOIADOR</span>
                <span className="truncate text-[34px] font-black text-white">{top.name}</span>
              </div>
              <span className="text-[30px] font-black tabular-nums text-amber-300">🪙 {top.coins}</span>
            </>
          ) : (
            <span className="w-full py-4 text-center text-[22px] text-white/40">
              Nenhum presente nesta rodada — mande o primeiro na próxima!
            </span>
          )}
        </div>

        <div className="flex gap-4">
          <Ranking title="TOP SUPPORTERS" entries={results.topSupporters} value={(e) => `🪙 ${e.coins}`} />
          <Ranking title="TOP LIKES" entries={results.topLikes} value={(e) => `❤ ${e.likes}`} />
        </div>

        <div className="flex items-center gap-5">
          <div className="flex flex-1 flex-col gap-2">
            <span className="text-[22px] text-white/60">
              Próxima partida em <b className="tabular-nums text-white">{secs}</b> s
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-amber-400 transition-[width] duration-100" style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
          <button
            onClick={onNext}
            className="rounded-2xl bg-amber-400 px-7 py-4 text-[24px] font-black text-black transition hover:bg-amber-300 active:scale-95"
          >
            ▶ Próxima rodada
          </button>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-white/[0.05] py-3">
      <span className="text-[18px] font-semibold tracking-[0.2em] text-white/45">{label.toUpperCase()}</span>
      <span className="text-[38px] font-black tabular-nums text-white">{value}</span>
    </div>
  );
}
