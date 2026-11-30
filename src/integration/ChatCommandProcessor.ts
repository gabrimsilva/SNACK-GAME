import type { GameCommand } from '../engine/types';
import { DEFAULT_INTERACTIONS, type InteractionSettings, type NormalizedLiveEvent } from './liveProtocol';

type ChatEvent = Extract<NormalizedLiveEvent, { type: 'chat' }>;

export type CommandAction = 'APPLE' | 'BOMB';

export type IgnoreReason = 'disabled' | 'not-command' | 'duplicate' | 'historical' | 'cooldown' | 'rate-limit';

export type CommandDecision =
  | { result: 'applied'; action: CommandAction; items: number; command: GameCommand }
  | { result: 'ignored'; reason: IgnoreReason; action?: CommandAction; retryInMs?: number };

export interface ChatCommandOptions {
  /** Por quanto tempo um eventId é lembrado (idempotência). */
  dedupeTtlMs: number;
  /** Mensagens anteriores ao início da sessão (− tolerância) são históricas. */
  historicalToleranceMs: number;
}

export const DEFAULT_CHAT_COMMAND_OPTIONS: ChatCommandOptions = {
  dedupeTtlMs: 10 * 60_000,
  historicalToleranceMs: 5_000,
};

/** Palavras aceitas (sem acento, minúsculas) → ação. */
const COMMANDS: Record<string, CommandAction> = {
  '!maca': 'APPLE',
  '!bomba': 'BOMB',
};

/** "!Maçã", "!maca", "!MAÇA" → "!maca": minúsculas e sem acentos. */
function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Ação do comando no início do comentário (ex.: "!maçã vai cobrinha"); null se não for comando. */
export function parseCommand(comment: string): CommandAction | null {
  const first = fold(comment.trim()).split(/\s+/)[0] ?? '';
  return COMMANDS[first] ?? null;
}

/**
 * ChatCommandProcessor — transforma comandos GRATUITOS do chat em itens do
 * jogo, com as mesmas regras para todos os espectadores:
 * - o mesmo `eventId` nunca é processado duas vezes;
 * - cada espectador pode usar um comando a cada `userCooldownMs`;
 * - no máximo `maxCommandsPerWindow` comandos (de todos) por `windowMs`;
 * - mensagens anteriores ao início da sessão (reenvio na reconexão) são ignoradas.
 * Presentes, curtidas, seguidores e compartilhamentos não passam por aqui:
 * nenhum deles gera itens.
 */
export class ChatCommandProcessor {
  settings: InteractionSettings;
  private readonly opts: ChatCommandOptions;
  private seen = new Map<string, number>();
  private lastByUser = new Map<string, number>();
  private recent: number[] = [];
  private sessionStart = 0;
  /** Contadores para o painel (recebidos/aplicados/ignorados por motivo). */
  readonly stats = {
    received: 0,
    applied: 0,
    ignored: { disabled: 0, 'not-command': 0, duplicate: 0, historical: 0, cooldown: 0, 'rate-limit': 0 } as Record<IgnoreReason, number>,
  };

  constructor(settings: InteractionSettings = DEFAULT_INTERACTIONS, options: Partial<ChatCommandOptions> = {}) {
    this.settings = { ...settings };
    this.opts = { ...DEFAULT_CHAT_COMMAND_OPTIONS, ...options };
  }

  setSettings(s: InteractionSettings): void {
    this.settings = { ...s };
  }

  /** Início da sessão (conexão): mensagens mais antigas são históricas. */
  startSession(at: number): void {
    this.sessionStart = at;
  }

  private gc(now: number): void {
    if (this.seen.size > 5000) {
      for (const [id, t] of this.seen) if (now - t > this.opts.dedupeTtlMs) this.seen.delete(id);
    }
    if (this.lastByUser.size > 5000) {
      for (const [u, t] of this.lastByUser) if (now - t > this.settings.userCooldownMs) this.lastByUser.delete(u);
    }
    const from = now - this.settings.windowMs;
    while (this.recent.length && this.recent[0] <= from) this.recent.shift();
  }

  private ignore(reason: IgnoreReason, extra: Partial<Extract<CommandDecision, { result: 'ignored' }>> = {}): CommandDecision {
    this.stats.ignored[reason]++;
    return { result: 'ignored', reason, ...extra };
  }

  process(ev: ChatEvent, now = Date.now()): CommandDecision {
    this.gc(now);
    const action = parseCommand(ev.comment);
    if (!action) return this.ignore('not-command');
    this.stats.received++;
    if (this.seen.has(ev.eventId)) return this.ignore('duplicate', { action });
    this.seen.set(ev.eventId, now);
    if (this.sessionStart > 0 && ev.at < this.sessionStart - this.opts.historicalToleranceMs) {
      return this.ignore('historical', { action });
    }
    if (!this.settings.commandsEnabled) return this.ignore('disabled', { action });
    const last = this.lastByUser.get(ev.user.userId);
    if (last !== undefined && now - last < this.settings.userCooldownMs) {
      return this.ignore('cooldown', { action, retryInMs: this.settings.userCooldownMs - (now - last) });
    }
    if (this.recent.length >= this.settings.maxCommandsPerWindow) {
      return this.ignore('rate-limit', { action, retryInMs: this.recent[0] + this.settings.windowMs - now });
    }
    this.lastByUser.set(ev.user.userId, now);
    this.recent.push(now);
    this.stats.applied++;
    const source = `chat:${ev.origin}:${ev.user.userId}`;
    const items = action === 'APPLE' ? this.settings.applesPerCommand : this.settings.bombsPerCommand;
    const command: GameCommand =
      action === 'APPLE' ? { type: 'ADD_APPLES', count: items, source } : { type: 'ADD_BOMBS', count: items, source };
    return { result: 'applied', action, items, command };
  }
}
