import { describe, expect, it } from 'vitest';
import { avatarDataUrl, initials } from '../src/integration/avatar';
import { SimulatedLiveSource } from '../src/integration/SimulatedLiveSource';
import { SupporterTracker } from '../src/integration/supporters';

const u = (name: string, avatarUrl?: string, userId = name) => ({ userId, username: name, displayName: name, avatarUrl });

describe('participação dos espectadores (somente interações gratuitas)', () => {
  it('ranqueia por comandos do chat e por curtidas — sem valores de presentes', () => {
    const t = new SupporterTracker();
    t.recordCommand('SIMULATED', u('luna'));
    t.recordCommand('SIMULATED', u('caio'));
    t.recordCommand('SIMULATED', u('luna'));
    t.recordLike('SIMULATED', u('bia'), 20);
    t.recordLike('SIMULATED', u('caio'), 50);
    expect(t.topParticipants().map((e) => [e.name, e.commands])).toEqual([
      ['luna', 2],
      ['caio', 1],
    ]);
    expect(t.topLikes().map((e) => [e.name, e.likes])).toEqual([
      ['caio', 50],
      ['bia', 20],
    ]);
    expect(Object.keys(t.topParticipants()[0]).some((k) => /coin|gift|valor/i.test(k))).toBe(false);
  });

  it('usa userId e foto de perfil quando informados; zera por rodada', () => {
    const t = new SupporterTracker();
    t.recordCommand('SIMULATED', u('Ana', 'https://x/ana.jpg', 'u1'));
    t.recordCommand('SIMULATED', u('Ana B.', undefined, 'u1'));
    expect(t.topParticipants()).toHaveLength(1);
    expect(t.topParticipants()[0]).toMatchObject({ id: 'u1', name: 'Ana B.', avatarUrl: 'https://x/ana.jpg', commands: 2 });
    t.resetRound();
    expect(t.topParticipants()).toEqual([]);
  });

  it('avatar local gerado a partir do nome (sem serviços externos)', () => {
    expect(initials('ana.gamer')).toBe('AG');
    expect(initials('luna')).toBe('LU');
    const url = avatarDataUrl('ana.gamer');
    expect(url.startsWith('data:image/svg+xml')).toBe(true);
    expect(decodeURIComponent(url)).toContain('AG');
  });

  it('eventos simulados (ambiente de testes) trazem perfil e foto', () => {
    const src = new SimulatedLiveSource({ seed: 3 });
    const ev = src.nextEvent();
    expect(ev.userId).toBe(ev.user);
    expect(ev.avatarUrl?.startsWith('data:image/svg+xml')).toBe(true);
  });
});
