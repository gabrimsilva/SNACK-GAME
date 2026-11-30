/**
 * ============================================================================
 *  PRESENTES → ITENS NO JOGO  (configuração manual — AJUSTE AQUI)
 * ============================================================================
 *
 * Só vale quando "Presentes geram itens" estiver LIGADO no painel
 * (⚙ Config. → Interações). Desligado, o jogo volta ao modo só-chat.
 *
 * ⚠ Na primeira LIVE o TikTok restringiu presentes por "solicitação
 *   artificial de presentes". Ligue por sua conta e risco.
 *
 * Como ajustar:
 * - `quantity`: itens por UNIDADE do presente (10 rosas = 10 × 3 = 30 maçãs).
 * - `action`:   'APPLE' (maçãs) ou 'BOMB' (bombas).
 * - `names`:    nomes aceitos, comparados sem acento e sem maiúsculas
 *               (o TikFinity costuma mandar o nome em inglês). Se um presente
 *               não for reconhecido, o histórico (aba Eventos) mostra o nome e
 *               o id recebidos: copie-os para cá.
 * - `giftIds`:  ids reais do TikTok (mais preciso que o nome). Deixe vazio até
 *               ver o id no histórico — nenhum id é inventado aqui.
 * - `emoji`:    ícone provisório na linha de presentes, até chegar a imagem
 *               oficial pelo TikFinity.
 * - A ORDEM da lista é a ordem da linha de presentes na tela.
 */
export interface GiftReward {
  /** Chave interna estável (não aparece na tela). */
  key: string;
  /** Nome exibido. */
  label: string;
  /** Nomes aceitos (sem acento/maiúsculas na comparação). */
  names: string[];
  /** Ids reais do presente, se conhecidos (opcional). */
  giftIds: string[];
  action: 'APPLE' | 'BOMB';
  /** Itens por unidade do presente. */
  quantity: number;
  /** Ícone provisório (até chegar a imagem oficial). */
  emoji: string;
}

export const GIFT_REWARDS: GiftReward[] = [
  { key: 'rosa', label: 'Rosa', names: ['rose', 'rosa'], giftIds: [], action: 'APPLE', quantity: 3, emoji: '🌹' },
  {
    key: 'rosa-vermelha',
    label: 'Rosa Vermelha',
    names: ['red rose', 'rosa vermelha', 'rosas vermelhas'],
    giftIds: [],
    action: 'APPLE',
    quantity: 30,
    emoji: '🥀',
  },
  { key: 'dinossauro', label: 'Dinossauro', names: ['dinosaur', 'dinossauro', 'dino'], giftIds: [], action: 'BOMB', quantity: 30, emoji: '🦖' },
  { key: 'rosquinha', label: 'Rosquinha', names: ['doughnut', 'donut', 'rosquinha'], giftIds: [], action: 'APPLE', quantity: 90, emoji: '🍩' },
  { key: 'capivara', label: 'Capivara', names: ['capybara', 'capivara'], giftIds: [], action: 'BOMB', quantity: 90, emoji: '🦫' },
  {
    key: 'coracao-diamante',
    label: 'Coração de Diamante',
    names: ['diamond heart', 'coracao de diamante', 'heart of diamond'],
    giftIds: [],
    action: 'APPLE',
    quantity: 300,
    emoji: '💎',
  },
];

/**
 * Fila de inserção (AJUSTE AQUI): os itens dos presentes entram aos poucos,
 * para o tabuleiro não ser inundado de uma vez (ex.: 300 maçãs ou 90 bombas).
 */
export const GIFT_PACING = {
  /** Itens liberados a cada passo da fila. */
  itemsPerStep: 3,
  /** Intervalo entre passos (ms). 3 itens a cada 250 ms ≈ 12 itens/s. */
  stepMs: 250,
  /** Não libera maçãs enquanto houver esta quantidade (ou mais) no tabuleiro. */
  maxApplesOnBoard: 60,
  /** Não libera bombas enquanto houver esta quantidade (ou mais) no tabuleiro. */
  maxBombsOnBoard: 12,
  /** Teto de itens aguardando na fila (o excedente é descartado e registrado). */
  maxPending: 5000,
};

/** "Coração de Diamante" → "coracao de diamante". */
export function foldName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Regra do presente (por id real, senão pelo nome). */
export function findGiftReward(giftId: string, giftName: string, rewards: readonly GiftReward[] = GIFT_REWARDS): GiftReward | undefined {
  const byId = rewards.find((r) => r.giftIds.includes(giftId));
  if (byId) return byId;
  const n = foldName(giftName);
  return rewards.find((r) => r.names.some((x) => foldName(x) === n));
}
