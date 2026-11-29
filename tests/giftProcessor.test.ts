import { describe, expect, it } from 'vitest';
import { GiftEventProcessor } from '../src/integration/GiftEventProcessor';
import type { GiftMapping, NormalizedLiveEvent } from '../src/integration/liveProtocol';

type Gift = Extract<NormalizedLiveEvent, { type: 'gift' }>;

const MAPPINGS: GiftMapping[] = [
  { reference: 'Rosa', matchNames: [], giftId: '5655', giftName: 'Rose', action: 'APPLE', quantity: 3, active: true, unitValue: 1 },
  { reference: 'Dinossauro', matchNames: [], giftId: '7777', giftName: 'Dino', action: 'BOMB', quantity: 30, active: true, unitValue: 10 },
  { reference: 'Inativo', matchNames: [], giftId: '8888', action: 'APPLE', quantity: 90, active: false },
];

let seq = 0;
function gift(over: Partial<Gift> = {}): Gift {
  return {
    type: 'gift',
    eventId: `e${++seq}`,
    origin: 'REAL',
    at: 1_000_000,
    user: { userId: 'u1', username: 'maria', displayName: 'Maria' },
    giftId: '5655',
    giftName: 'Rose',
    repeatCount: 1,
    repeatEnd: true,
    streakable: false,
    ...over,
  };
}

const proc = () => new GiftEventProcessor(() => MAPPINGS);

describe('GiftEventProcessor — multiplicação e ações', () => {
  it('uma rosa gera 3 maçãs; 10 rosas de uma vez geram 30', () => {
    const p = proc();
    expect(p.process(gift())).toMatchObject({ result: 'applied', items: 3, command: { type: 'ADD_APPLES', count: 3 } });
    expect(p.process(gift({ repeatCount: 10 }))).toMatchObject({ result: 'applied', units: 10, items: 30 });
  });

  it('dinossauro gera bombas; valor informado pelo provedor é somado', () => {
    const d = proc().process(gift({ giftId: '7777', giftName: 'Dino', repeatCount: 2, unitValue: 10 }));
    expect(d).toMatchObject({ result: 'applied', items: 60, value: 20, command: { type: 'ADD_BOMBS', count: 60 } });
  });

  it('presente não mapeado é registrado mas não executa ação; inativo idem', () => {
    const p = proc();
    expect(p.process(gift({ giftId: '999' }))).toEqual({ result: 'ignored', reason: 'unmapped' });
    expect(p.process(gift({ giftId: '8888' }))).toEqual({ result: 'ignored', reason: 'inactive' });
  });

  it('mapeamento sem id real (referência provisória) nunca casa por nome', () => {
    const p = new GiftEventProcessor(() => [{ reference: 'Rosa', matchNames: ['rose'], action: 'APPLE', quantity: 3, active: true }]);
    expect(p.process(gift({ giftName: 'Rose' }))).toMatchObject({ result: 'ignored', reason: 'unmapped' });
  });
});

describe('GiftEventProcessor — combos e idempotência', () => {
  it('combo incremental: só o delta vira itens; o fim não duplica', () => {
    const p = proc();
    const s = { streakable: true, repeatEnd: false, groupId: 'g1' };
    const r1 = p.process(gift({ ...s, repeatCount: 1 }));
    const r2 = p.process(gift({ ...s, repeatCount: 4 }));
    const r3 = p.process(gift({ ...s, repeatCount: 10, repeatEnd: true }));
    const r4 = p.process(gift({ ...s, repeatCount: 10, repeatEnd: true })); // fim repetido, outro id
    const items = [r1, r2, r3].map((r) => (r.result === 'applied' ? r.items : 0));
    expect(items).toEqual([3, 9, 18]);
    expect(items.reduce((a, b) => a + b, 0)).toBe(30); // 10 rosas = 30 maçãs, exatamente
    expect(r4).toEqual({ result: 'ignored', reason: 'duplicate' });
  });

  it('modo "somente no fim do combo": nada antes, tudo de uma vez no fim', () => {
    const p = new GiftEventProcessor(() => MAPPINGS, { streakMode: 'onEnd' });
    const s = { streakable: true, groupId: 'g2' };
    expect(p.process(gift({ ...s, repeatCount: 3, repeatEnd: false })).result).toBe('pending');
    expect(p.process(gift({ ...s, repeatCount: 7, repeatEnd: true }))).toMatchObject({ result: 'applied', units: 7, items: 21 });
  });

  it('o mesmo evento (eventId) nunca é processado duas vezes', () => {
    const p = proc();
    const e = gift({ eventId: 'fixo' });
    expect(p.process(e).result).toBe('applied');
    expect(p.process(e)).toEqual({ result: 'ignored', reason: 'duplicate' });
  });

  it('reconexão no meio do combo: continua a conta, sem reprocessar', () => {
    const p = proc();
    const s = { streakable: true, repeatEnd: false, groupId: 'g3' };
    p.process(gift({ ...s, repeatCount: 5 }));
    // reconectou: o provedor reenvia o acumulado (5) e depois 8 com fim
    expect(p.process(gift({ ...s, repeatCount: 5 }))).toEqual({ result: 'ignored', reason: 'duplicate' });
    expect(p.process(gift({ ...s, repeatCount: 8, repeatEnd: true }))).toMatchObject({ result: 'applied', units: 3, items: 9 });
  });

  it('atualização fora de ordem (acumulado menor) é descartada', () => {
    const p = proc();
    const s = { streakable: true, repeatEnd: false, groupId: 'g4' };
    p.process(gift({ ...s, repeatCount: 6 }));
    expect(p.process(gift({ ...s, repeatCount: 4 }))).toEqual({ result: 'ignored', reason: 'stale-streak' });
  });

  it('eventos históricos da conexão inicial não são tratados como novos', () => {
    const p = proc();
    p.startSession(2_000_000);
    expect(p.process(gift({ at: 1_000_000 }))).toEqual({ result: 'ignored', reason: 'historical' });
    expect(p.process(gift({ at: 2_000_500 })).result).toBe('applied');
  });

  it('combos de espectadores diferentes são independentes', () => {
    const p = proc();
    const s = { streakable: true, repeatEnd: false, groupId: 'g5' };
    const a = p.process(gift({ ...s, repeatCount: 2 }));
    const b = p.process(gift({ ...s, repeatCount: 2, user: { userId: 'u2', username: 'joao', displayName: 'João' } }));
    expect([a, b].map((r) => (r.result === 'applied' ? r.items : 0))).toEqual([6, 6]);
  });
});
