import { describe, expect, it } from 'vitest';
import { createGame } from '../src/game';
import { LiveBridge } from '../src/integration/LiveBridge';
import { mapLiveEvent } from '../src/integration/liveEvents';
import { SimulatedLiveSource } from '../src/integration/SimulatedLiveSource';

describe('mapeamento de eventos da live', () => {
  it('converte presentes, likes e comandos de chat', () => {
    expect(mapLiveEvent({ kind: 'gift', user: 'a', gift: 'rosa', repeat: 2 })).toEqual([
      { type: 'ADD_APPLES', count: 6, source: 'gift:a' },
    ]);
    expect(mapLiveEvent({ kind: 'gift', user: 'a', gift: 'caveira', repeat: 1 })[0]).toMatchObject({
      type: 'ADD_BOMBS',
      count: 3,
    });
    expect(mapLiveEvent({ kind: 'like', user: 'a', count: 12 })[0]).toMatchObject({ count: 2 });
    expect(mapLiveEvent({ kind: 'like', user: 'a', count: 2 })).toEqual([]);
    expect(mapLiveEvent({ kind: 'comment', user: 'a', text: ' !BOMBA ' })[0]).toMatchObject({
      type: 'ADD_BOMBS',
      count: 1,
    });
    expect(mapLiveEvent({ kind: 'comment', user: 'a', text: 'oi' })).toEqual([]);
  });

  it('a ponte entrega os comandos ao motor', () => {
    const game = createGame({ seed: 9 });
    const bridge = new LiveBridge((c) => game.dispatch(c));
    bridge.handle({ kind: 'gift', user: 'x', gift: 'galaxia', repeat: 1 });
    const s = game.getState();
    const gifts = [...s.apples].filter((c) => s.appleOrigin.get(c) === 'gift');
    expect(gifts).toHaveLength(30);
  });

  it('fonte simulada é determinística por semente', () => {
    const a = new SimulatedLiveSource({ seed: 11 });
    const b = new SimulatedLiveSource({ seed: 11 });
    for (let i = 0; i < 20; i++) expect(a.nextEvent()).toEqual(b.nextEvent());
  });
});
