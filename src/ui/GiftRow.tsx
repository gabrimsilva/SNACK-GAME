import { GIFT_REWARDS } from '../integration/giftRewards';

/**
 * Linha dos presentes configurados (acima do tabuleiro), só quando
 * "presentes geram itens" está ligado. Ícone: imagem oficial recebida pelo
 * TikFinity (quando já vista) ou o emoji provisório de giftRewards.ts.
 * Quantidades e ordem vêm de src/integration/giftRewards.ts.
 */
export function GiftRow({ images, width }: { images: Record<string, string>; width: number }) {
  return (
    <div data-gift-row className="flex gap-2 self-center" style={{ width }}>
      {GIFT_REWARDS.map((g) => {
        const apple = g.action === 'APPLE';
        return (
          <div
            key={g.key}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-amber-300/30 bg-gradient-to-b from-amber-400/[0.12] to-black/40 px-2 py-1.5"
          >
            {images[g.key] ? (
              <img src={images[g.key]} alt="" width={40} height={40} referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 object-contain" />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center text-[30px] leading-none">{g.emoji}</span>
            )}
            <div className="flex min-w-0 flex-col">
              {/* Nomes longos (ex.: "Coração de Diamante") quebram em até 2 linhas. */}
              <span className="line-clamp-2 text-[12.5px] font-semibold leading-[1.1] text-amber-100/70">{g.label}</span>
              <span className={`whitespace-nowrap text-[21px] font-black tabular-nums ${apple ? 'text-amber-300' : 'text-orange-300'}`}>
                +{g.quantity} {apple ? '🍎' : '💣'}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
