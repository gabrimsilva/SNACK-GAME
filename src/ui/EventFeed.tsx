import type { FeedItem } from './useGameEngine';

const TONE: Record<FeedItem['tone'], string> = {
  apple: 'text-red-300',
  bomb: 'text-orange-300',
  info: 'text-white/50',
  win: 'text-emerald-300',
  loss: 'text-rose-300',
};

export function EventFeed({ items, rows }: { items: FeedItem[]; rows: number }) {
  return (
    <div className="flex flex-col gap-2 overflow-hidden" style={{ height: rows * 52 }}>
      {items.length === 0 && (
        <div className="text-[22px] text-white/30">Nenhum evento ainda. Ative a live simulada para testar.</div>
      )}
      {items.slice(0, rows).map((it, i) => (
        <div
          key={it.id}
          className="feed-in flex items-center justify-between rounded-2xl bg-white/[0.04] px-5 py-2 text-[22px]"
          style={{ opacity: 1 - i * 0.12 }}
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
