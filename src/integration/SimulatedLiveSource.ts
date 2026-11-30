import { Rng } from '../engine/rng';
import { avatarDataUrl } from './avatar';
import type { LiveEvent, LiveEventSource } from './liveEvents';

const USERS = ['ana.gamer', 'joao_live', 'mari🐍', 'pedrinho', 'luna', 'caio.dev', 'bia', 'rafa_ttk'];
// Nomes como o TikFinity costuma enviar (ver giftRewards.ts); "Galaxy" não está configurado.
const GIFTS = ['Rose', 'Rose', 'Rose', 'Red Rose', 'Dinosaur', 'Doughnut', 'Capybara', 'Diamond Heart', 'Galaxy'];
const COMMENTS = ['!maçã', '!bomba', 'vai cobrinha!', '!maca', 'que IA top', '!Maçã'];

export interface SimulatedSourceOptions {
  /** Intervalo médio entre eventos (ms). */
  intervalMs: number;
  seed: number;
}

/** Gera eventos falsos de live em intervalos aleatórios — apenas para testes (sempre SIMULATED). */
export class SimulatedLiveSource implements LiveEventSource {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly rng: Rng;
  private readonly opts: SimulatedSourceOptions;

  constructor(options: Partial<SimulatedSourceOptions> = {}) {
    this.opts = { intervalMs: 1500, seed: Date.now(), ...options };
    this.rng = new Rng(this.opts.seed);
  }

  /** Gera um evento aleatório (exposto para testes e para o botão "evento único"). */
  nextEvent(): LiveEvent {
    const user = this.rng.pick(USERS);
    return { ...this.rawEvent(user), userId: user, avatarUrl: avatarDataUrl(user) };
  }

  private rawEvent(user: string): LiveEvent {
    const roll = this.rng.next();
    // Presentes só geram itens com "presentes geram itens" ligado no painel.
    if (roll < 0.3) return { kind: 'like', user, count: 5 + this.rng.int(20) };
    if (roll < 0.4) return { kind: 'gift', user, gift: this.rng.pick(GIFTS), repeat: 1 + this.rng.int(2) };
    if (roll < 0.5) return { kind: 'follow', user };
    if (roll < 0.55) return { kind: 'share', user };
    return { kind: 'comment', user, text: this.rng.pick(COMMENTS) };
  }

  start(onEvent: (e: LiveEvent) => void): void {
    this.stop();
    const schedule = () => {
      const delay = this.opts.intervalMs * (0.4 + this.rng.next() * 1.2);
      this.timer = setTimeout(() => {
        onEvent(this.nextEvent());
        schedule();
      }, delay);
    };
    schedule();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
