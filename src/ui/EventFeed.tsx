import type { FeedItem } from './useGameEngine';

const TONE: Record<FeedItem['tone'], string> = {
  apple: 'text-red-300',
  bomb: 'text-orange-300',
  info: 'text-white/50',
  win: 'text-emerald-300',
  loss: 'text-rose-300',
};

/** Altura de cada linha do histórico (pixels do palco). */
const ROW_H = 40;

/** `placeholder`: mostra o convite para testar quando vazio (oculto no modo transmissão). */
export function EventFeed({ items, rows, placeholder = true }: { items: FeedItem[]; rows: number; placeholder?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 overflow-hidden" style={{ height: rows * ROW_H + (rows - 1) * 6 }}>
      {items.length === 0 && placeholder && (
        <div className="text-[20px] text-white/30">Nenhum evento ainda. Ative a live simulada para testar.</div>
      )}
      {items.slice(0, rows).map((it, i) => (
        <div
          key={it.id}
          className="feed-in flex items-center justify-between rounded-xl bg-white/[0.04] px-4 text-[21px] leading-tight"
          style={{ height: ROW_H, opacity: 1 - i * 0.12 }}
        >
          <span className="truncate">
            <b className="text-amber-200">@{it.user}</b> <span className="text-white/70">{it.text}</span>
          </span>
          <span className={`ml-4 shrink-0 font-bold ${TONE[it.tone]}`}>{it.effect}</span>
        </div>
      ))}
    </div>
  );
}
