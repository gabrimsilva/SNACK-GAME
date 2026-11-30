import { avatarDataUrl } from '../integration/avatar';
import type { Highlight } from '../integration/HighlightQueue';

/**
 * Destaque discreto do espectador que usou um comando do chat (ou enviou um
 * presente, quando "presentes geram itens" está ligado). Fica no rodapé
 * (fora do tabuleiro); a fila garante um destaque por vez.
 */
export function ViewerHighlight({ item }: { item: Highlight | null }) {
  if (!item) return <div style={{ height: 60 }} />;
  const apple = item.action === 'APPLE';
  return (
    <div
      key={item.id}
      className="feed-in flex h-[60px] items-center gap-3 rounded-xl border border-amber-300/25 bg-gradient-to-r from-amber-400/15 to-transparent px-3"
    >
      <img
        src={item.avatarUrl ?? avatarDataUrl(item.displayName)}
        alt=""
        width={44}
        height={44}
        referrerPolicy="no-referrer"
        className="h-[44px] w-[44px] rounded-full border-2 border-white/25 object-cover"
      />
      <div className="flex min-w-0 flex-1 items-baseline gap-3">
        <span className="truncate text-[23px] font-black text-white">
          {item.displayName}
          {item.origin === 'SIMULATED' && <span className="ml-2 text-[16px] font-bold text-white/40">SIMULADO</span>}
        </span>
        <span className="shrink-0 text-[20px] text-white/70">
          {item.giftName
            ? `🎁 enviou ${item.units && item.units > 1 ? `${item.units}× ` : ''}${item.giftName}`
            : `💬 comentou ${apple ? '!maçã' : '!bomba'}`}
        </span>
      </div>
      {item.giftImageUrl && (
        <img src={item.giftImageUrl} alt="" width={44} height={44} referrerPolicy="no-referrer" className="h-[44px] w-[44px] object-contain" />
      )}
      <span className={`text-[27px] font-black tabular-nums ${apple ? 'text-red-300' : 'text-orange-300'}`}>
        +{item.items} {apple ? '🍎' : '💣'}
      </span>
    </div>
  );
}
