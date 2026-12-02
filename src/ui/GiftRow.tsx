/**
 * Linha de presentes acima do tabuleiro — SÓ EXIBIÇÃO (os itens continuam
 * sendo inseridos manualmente em ⚙ Config. → Itens). Aparece com `?presentes=1`
 * na URL. ⚠ O TikTok já restringiu esta LIVE por "solicitação artificial de
 * presentes": usar por sua conta e risco.
 *
 * AJUSTE AQUI: nomes, ícones, quantidades e ordem.
 */
export const GIFT_MENU: Array<{ label: string; emoji: string; item: 'apple' | 'bomb'; quantity: number }> = [
  { label: 'Rosa', emoji: '🌹', item: 'apple', quantity: 3 },
  { label: 'Rosa Vermelha', emoji: '🥀', item: 'apple', quantity: 30 },
  { label: 'Dinossauro', emoji: '🦖', item: 'bomb', quantity: 30 },
  { label: 'Rosquinha', emoji: '🍩', item: 'apple', quantity: 90 },
  { label: 'Capivara', emoji: '🦫', item: 'bomb', quantity: 90 },
  { label: 'Coração de Diamante', emoji: '💎', item: 'apple', quantity: 300 },
];

export function GiftRow({ width }: { width: number }) {
  return (
    <div data-gift-row className="flex gap-2 self-center" style={{ width }}>
      {GIFT_MENU.map((g) => {
        const apple = g.item === 'apple';
        return (
          <div
            key={g.label}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-amber-300/30 bg-gradient-to-b from-amber-400/[0.12] to-black/40 px-2 py-1.5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center text-[30px] leading-none">{g.emoji}</span>
            <div className="flex min-w-0 flex-col">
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
