import { avatarDataUrl } from '../integration/avatar';
import type { Highlight } from '../integration/HighlightQueue';

/**
 * Destaque discreto do espectador que enviou presente. Fica no rodapé (fora
 * do tabuleiro); a fila garante um destaque por vez, sem sobreposição.
 */
export function ViewerHighlight({ item }: { item: Highlight | null }) {
  if (!item) return <div style={{ height: 76 }} />;
  const apple = item.action === 'APPLE';
  return (
    <div
      key={item.id}
      className="feed-in flex h-[76px] items-center gap-4 rounded-2xl border border-amber-300/25 bg-gradient-to-r from-amber-400/15 to-transparent px-4"
    >
      <img
        src={item.avatarUrl ?? avatarDataUrl(item.displayName)}
        alt=""
        width={52}
        height={52}
        referrerPolicy="no-referrer"
        className="h-[52px] w-[52px] rounded-full border-2 border-white/25 object-cover"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[24px] font-black text-white">
          {item.displayName}
          {item.origin === 'SIMULATED' && <span className="ml-2 text-[16px] font-bold text-white/40">SIMULADO</span>}
        </span>
        <span className="truncate text-[20px] text-white/70">
          enviou {item.units > 1 ? `${item.units}× ` : ''}
          {item.giftName}
        </span>
      </div>
      {item.giftImageUrl ? (
        <img src={item.giftImageUrl} alt="" width={52} height={52} referrerPolicy="no-referrer" className="h-[52px] w-[52px] object-contain" />
      ) : (
        <span className="text-[40px]">🎁</span>
      )}
      <span className={`text-[30px] font-black tabular-nums ${apple ? 'text-red-300' : 'text-orange-300'}`}>
        +{item.items} {apple ? '🍎' : '💣'}
      </span>
    </div>
  );
}
