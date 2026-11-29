import type { EventBus } from '../engine/EventBus';
import type { GameEvent } from '../engine/types';
import type { SoundPlayer } from './SoundManager';

/**
 * Liga os eventos do motor aos sons, de forma síncrona (no mesmo passo):
 * - appleEaten / maçã dourada → mordida crocante (exclusiva das maçãs);
 * - bombEaten → explosão curta;
 * - item gerador de bombas → som especial;
 * - countdownTick → bipe (3, 2, 1) e acorde no GO!;
 * - vitória → arpejo de comemoração.
 * Retorna a função para desligar.
 */
export function bindGameAudio(events: EventBus<GameEvent>, sound: SoundPlayer): () => void {
  return events.on((ev) => {
    switch (ev.type) {
      case 'appleEaten':
        sound.playEat();
        break;
      case 'bombEaten':
        sound.playImpact?.();
        break;
      case 'specialConsumed':
        if (ev.kind === 'GOLDEN_APPLE') sound.playEat();
        else sound.play?.('special');
        break;
      case 'countdownTick':
        sound.play?.(ev.value > 0 ? 'tick' : 'go');
        break;
      case 'gameOver':
        if (ev.reason === 'victory') sound.play?.('victory');
        break;
    }
  });
}
