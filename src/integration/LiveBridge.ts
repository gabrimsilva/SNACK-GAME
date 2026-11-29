import type { GameCommand } from '../engine/types';
import { DEFAULT_RULES, mapLiveEvent, type LiveEvent, type LiveEventSource, type MappingRules } from './liveEvents';

export interface BridgedEvent {
  id: number;
  at: number;
  event: LiveEvent;
  commands: GameCommand[];
}

/**
 * Conecta uma fonte de eventos (simulada hoje, TikTok amanhã) ao motor.
 * O motor só enxerga `dispatch(GameCommand)`.
 */
export class LiveBridge {
  private seq = 0;
  private active: LiveEventSource | null = null;

  constructor(
    private readonly dispatch: (cmd: GameCommand) => void,
    private readonly onBridged: (e: BridgedEvent) => void = () => {},
    private readonly rules: MappingRules = DEFAULT_RULES,
  ) {}

  handle(event: LiveEvent): BridgedEvent {
    const commands = mapLiveEvent(event, this.rules);
    for (const c of commands) this.dispatch(c);
    const bridged = { id: ++this.seq, at: Date.now(), event, commands };
    this.onBridged(bridged);
    return bridged;
  }

  connect(source: LiveEventSource): void {
    this.disconnect();
    this.active = source;
    source.start((e) => this.handle(e));
  }

  disconnect(): void {
    this.active?.stop();
    this.active = null;
  }

  get connected(): boolean {
    return this.active !== null;
  }
}
