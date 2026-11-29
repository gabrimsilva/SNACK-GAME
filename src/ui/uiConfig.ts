import type { SoundKind } from '../audio/SoundManager';
import { DEFAULT_EFFECTS, type EffectsOptions } from '../render/effects';

/**
 * Parâmetros visuais/sonoros da interface — centralizados aqui para o futuro
 * painel administrativo (nenhum valor fixo espalhado pelo código).
 */
export const UI_CONFIG = {
  /** Duração da pontuação flutuante (ms). */
  floatingScoreDurationMs: 800,
  /** Quanto o texto sobe (em células). */
  floatingScoreRiseCells: 1.3,
  /** Efeitos de impacto/comemoração (intensidade, durações, flash, tremor). */
  effects: { ...DEFAULT_EFFECTS } as EffectsOptions,
  /** Volume relativo de cada efeito sonoro (0..1). */
  soundVolumes: {
    eat: 1,
    impact: 0.8,
    tick: 0.45,
    go: 0.55,
    victory: 0.7,
    special: 0.6,
  } as Record<SoundKind, number>,
  /** Quantos participantes em cada ranking do painel de resultados. */
  rankingSize: 5,
  /** Tempo de cada destaque de espectador (ms). */
  highlightDurationMs: 3200,
};
