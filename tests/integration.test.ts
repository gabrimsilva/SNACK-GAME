import { describe, expect, it } from 'vitest';
import { toNormalized } from '../src/integration/liveEvents';
import { SimulatedLiveSource } from '../src/integration/SimulatedLiveSource';

describe('fonte simulada', () => {
  it('converte eventos simulados para o protocolo interno, sempre como SIMULATED', () => {
    expect(toNormalized({ kind: 'comment', user: 'a', text: '!maca' }, 'sim:1', 5)).toMatchObject({
      type: 'chat',
      origin: 'SIMULATED',
      eventId: 'sim:1',
      comment: '!maca',
      user: { userId: 'a', displayName: 'a' },
    });
    expect(toNormalized({ kind: 'gift', user: 'a', gift: 'rosa', repeat: 2 }, 'sim:2', 5)).toMatchObject({
      type: 'gift',
      origin: 'SIMULATED',
      repeatCount: 2,
    });
    expect(toNormalized({ kind: 'follow', user: 'a' }, 'sim:3', 5).type).toBe('follow');
  });

  it('é determinística por semente e gera comandos do chat', () => {
    const a = new SimulatedLiveSource({ seed: 11 });
    const b = new SimulatedLiveSource({ seed: 11 });
    for (let i = 0; i < 20; i++) expect(a.nextEvent()).toEqual(b.nextEvent());
    const evs = Array.from({ length: 200 }, () => a.nextEvent());
    expect(evs.some((e) => e.kind === 'comment' && /^!/.test(e.text))).toBe(true);
  });
});
