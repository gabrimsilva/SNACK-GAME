import { describe, expect, it } from 'vitest';
import { avatarDataUrl, initials } from '../src/integration/avatar';
import { SimulatedLiveSource } from '../src/integration/SimulatedLiveSource';
import { SupporterTracker } from '../src/integration/supporters';

describe('apoiadores (estrutura pronta para o TikTok)', () => {
  it('ranqueia por valor dos presentes e por curtidas', () => {
    const t = new SupporterTracker();
    t.record({ kind: 'gift', user: 'luna', gift: 'rosa', repeat: 3 }); // 3
    t.record({ kind: 'gift', user: 'caio', gift: 'coracao', repeat: 1 }); // 5
    t.record({ kind: 'gift', user: 'luna', gift: 'coracao', repeat: 1 }); // 3 + 5 = 8
    t.record({ kind: 'like', user: 'bia', count: 20 });
    t.record({ kind: 'like', user: 'caio', count: 50 });
    t.record({ kind: 'follow', user: 'pedro' });
    expect(t.topSupporter()).toMatchObject({ name: 'luna', coins: 8, gifts: 4 });
    expect(t.topSupporters().map((e) => e.name)).toEqual(['luna', 'caio']);
    expect(t.topLikes().map((e) => [e.name, e.likes])).toEqual([
      ['caio', 50],
      ['bia', 20],
    ]);
  });

  it('usa userId e foto de perfil quando informados; zera por rodada', () => {
    const t = new SupporterTracker();
    t.record({ kind: 'gift', user: 'Ana', userId: 'u1', avatarUrl: 'https://x/ana.jpg', gift: 'rosa', repeat: 1 });
    t.record({ kind: 'gift', user: 'Ana B.', userId: 'u1', gift: 'rosa', repeat: 1 });
    expect(t.topSupporters()).toHaveLength(1);
    expect(t.topSupporter()).toMatchObject({ id: 'u1', name: 'Ana B.', avatarUrl: 'https://x/ana.jpg', coins: 2 });
    t.resetRound();
    expect(t.topSupporter()).toBeNull();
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
