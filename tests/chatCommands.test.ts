/**
 * Configurações de interação do servidor (protocolo). Os comandos do chat
 * foram removidos do jogo; o servidor ainda valida o que recebe.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_INTERACTIONS, validateInteractionSettings, type InteractionSettings } from '../src/integration/liveProtocol';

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

  it('não existe nenhuma configuração ligada a presentes', () => {
    expect(Object.keys(DEFAULT_INTERACTIONS).some((k) => /gift|presente|coin|diamond|valor/i.test(k))).toBe(false);
  });
});
