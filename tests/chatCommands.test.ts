/**
 * Comandos gratuitos do chat: !maçã / !bomba, intervalo por espectador,
 * limite global, duplicados, mensagens antigas e configurações.
 */
import { describe, expect, it } from 'vitest';
import { ChatCommandProcessor, parseCommand } from '../src/integration/ChatCommandProcessor';
import {
  DEFAULT_INTERACTIONS,
  validateInteractionSettings,
  type InteractionSettings,
  type NormalizedLiveEvent,
} from '../src/integration/liveProtocol';

type Chat = Extract<NormalizedLiveEvent, { type: 'chat' }>;
let seq = 0;
const chat = (comment: string, userId = 'u1', over: Partial<Chat> = {}): Chat => ({
  type: 'chat',
  eventId: `c${++seq}`,
  origin: 'REAL',
  at: 1_000_000,
  user: { userId, username: userId, displayName: userId },
  comment,
  ...over,
});

describe('reconhecimento dos comandos', () => {
  it('!maçã, !maça, !maca, !MAÇÃ → maçã; !bomba → bomba; outros textos não são comando', () => {
    for (const c of ['!maçã', '!maça', '!maca', '!MAÇÃ', '  !Maca vai cobrinha']) expect(parseCommand(c)).toBe('APPLE');
    for (const c of ['!bomba', '!BOMBA', '!bomba agora']) expect(parseCommand(c)).toBe('BOMB');
    for (const c of ['maçã', 'quero !maca', '!macas', '!bombas', '', 'oi']) expect(parseCommand(c)).toBeNull();
  });
});

describe('processamento', () => {
  it('!maçã adiciona 3 maçãs e !bomba 3 bombas (valores iniciais)', () => {
    const p = new ChatCommandProcessor();
    expect(p.process(chat('!maçã', 'a'), 0)).toMatchObject({ result: 'applied', action: 'APPLE', items: 3, command: { type: 'ADD_APPLES', count: 3 } });
    expect(p.process(chat('!bomba', 'b'), 0)).toMatchObject({ result: 'applied', action: 'BOMB', items: 3, command: { type: 'ADD_BOMBS', count: 3 } });
  });

  it('controle de spam: 1 comando a cada 30 s por espectador; outros espectadores não são afetados', () => {
    const p = new ChatCommandProcessor();
    expect(p.process(chat('!maca', 'a'), 0).result).toBe('applied');
    const d = p.process(chat('!bomba', 'a'), 10_000);
    expect(d).toMatchObject({ result: 'ignored', reason: 'cooldown' });
    expect(d.result === 'ignored' && d.retryInMs).toBe(20_000);
    expect(p.process(chat('!maca', 'b'), 10_000).result).toBe('applied');
    expect(p.process(chat('!maca', 'a'), 29_999).result).toBe('ignored');
    expect(p.process(chat('!maca', 'a'), 30_000).result).toBe('applied');
    expect(p.stats).toMatchObject({ received: 5, applied: 3 });
    expect(p.stats.ignored.cooldown).toBe(2);
  });

  it('comando ignorado não renova o intervalo do espectador', () => {
    const p = new ChatCommandProcessor();
    p.process(chat('!maca', 'a'), 0);
    for (let t = 1000; t < 30_000; t += 1000) p.process(chat('!maca', 'a'), t); // spam
    expect(p.process(chat('!maca', 'a'), 30_000).result).toBe('applied');
  });

  it('limite de comandos simultâneos: no máximo N por janela, somando todos os espectadores', () => {
    const p = new ChatCommandProcessor({ ...DEFAULT_INTERACTIONS, maxCommandsPerWindow: 3, windowMs: 10_000 });
    const r = ['a', 'b', 'c', 'd'].map((u) => p.process(chat('!maca', u), 1000).result);
    expect(r).toEqual(['applied', 'applied', 'applied', 'ignored']);
    expect(p.stats.ignored['rate-limit']).toBe(1);
    expect(p.process(chat('!maca', 'e'), 10_999).result).toBe('ignored');
    expect(p.process(chat('!maca', 'e'), 11_000).result).toBe('applied'); // janela andou
  });

  it('eventos duplicados (mesmo id) não são processados duas vezes', () => {
    const p = new ChatCommandProcessor();
    const ev = chat('!maca', 'a');
    expect(p.process(ev, 0).result).toBe('applied');
    expect(p.process(ev, 60_000)).toMatchObject({ result: 'ignored', reason: 'duplicate' });
    expect(p.stats.applied).toBe(1);
  });

  it('mensagens anteriores ao início da conexão (reenvio na reconexão) são ignoradas', () => {
    const p = new ChatCommandProcessor();
    p.startSession(2_000_000);
    expect(p.process(chat('!maca', 'a', { at: 1_000_000 }), 2_000_100)).toMatchObject({ result: 'ignored', reason: 'historical' });
    expect(p.process(chat('!maca', 'a', { at: 1_999_000 }), 2_000_100).result).toBe('applied'); // dentro da tolerância
  });

  it('comandos desativados e quantidades configuráveis', () => {
    const p = new ChatCommandProcessor();
    p.setSettings({ ...DEFAULT_INTERACTIONS, commandsEnabled: false });
    expect(p.process(chat('!maca', 'a'), 0)).toMatchObject({ result: 'ignored', reason: 'disabled' });
    p.setSettings({ ...DEFAULT_INTERACTIONS, applesPerCommand: 5, bombsPerCommand: 1 });
    expect(p.process(chat('!maca', 'b'), 0)).toMatchObject({ items: 5 });
    expect(p.process(chat('!bomba', 'c'), 0)).toMatchObject({ items: 1 });
  });
});

describe('validação das configurações', () => {
  it('aceita valores dentro dos limites; recusa fora dos limites ou campos inválidos', () => {
    expect(validateInteractionSettings(DEFAULT_INTERACTIONS)).toEqual(DEFAULT_INTERACTIONS);
    const bad: Array<Partial<Record<keyof InteractionSettings, unknown>>> = [
      { applesPerCommand: 0 },
      { bombsPerCommand: 1000 },
      { userCooldownMs: 1000 }, // abaixo de 5 s
      { maxCommandsPerWindow: 'muitos' },
      { commandsEnabled: 'sim' },
    ];
    for (const b of bad) expect(validateInteractionSettings({ ...DEFAULT_INTERACTIONS, ...b })).toBeNull();
    expect(validateInteractionSettings(null)).toBeNull();
  });

  it('presentes → itens é opcional e começa DESLIGADO; nada usa valor monetário', () => {
    expect(DEFAULT_INTERACTIONS.giftRewardsEnabled).toBe(false);
    expect(Object.keys(DEFAULT_INTERACTIONS).some((k) => /coin|diamond|valor/i.test(k))).toBe(false);
  });
});
