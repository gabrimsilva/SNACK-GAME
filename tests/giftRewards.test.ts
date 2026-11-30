/**
 * Presentes → itens (chave "presentes geram itens"), reconhecimento por nome,
 * combos/duplicados e a fila de inserção que evita inundar o tabuleiro.
 */
import { describe, expect, it } from 'vitest';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { createGame } from '../src/game';
import { findGiftReward, foldName, GIFT_PACING, GIFT_REWARDS } from '../src/integration/giftRewards';
import { GiftRewardProcessor, RewardQueue } from '../src/integration/GiftRewardProcessor';
import { HighlightQueue } from '../src/integration/HighlightQueue';
import { LiveController } from '../src/integration/LiveController';
import { DEFAULT_INTERACTIONS, validateInteractionSettings, type NormalizedLiveEvent } from '../src/integration/liveProtocol';
import { SupporterTracker } from '../src/integration/supporters';
import { INSTANT } from './helpers';

type Gift = Extract<NormalizedLiveEvent, { type: 'gift' }>;
let seq = 0;
const gift = (giftName: string, over: Partial<Gift> = {}): Gift => ({
  type: 'gift',
  eventId: `g${++seq}`,
  origin: 'REAL',
  at: 1_000_000,
  user: { userId: 'u1', username: 'maria', displayName: 'Maria' },
  giftId: `id-${giftName}`,
  giftName,
  repeatCount: 1,
  repeatEnd: true,
  streakable: false,
  ...over,
});

describe('tabela de presentes (giftRewards.ts)', () => {
  it('seis presentes com as quantidades combinadas, na ordem da tela', () => {
    expect(GIFT_REWARDS.map((g) => [g.label, g.action, g.quantity])).toEqual([
      ['Rosa', 'APPLE', 3],
      ['Rosa Vermelha', 'APPLE', 30],
      ['Dinossauro', 'BOMB', 30],
      ['Rosquinha', 'APPLE', 90],
      ['Capivara', 'BOMB', 90],
      ['Coração de Diamante', 'APPLE', 300],
    ]);
    // nenhum id inventado
    expect(GIFT_REWARDS.every((g) => g.giftIds.length === 0)).toBe(true);
  });

  it('reconhece pelo nome sem acento/maiúsculas (EN e PT); id configurado tem prioridade', () => {
    expect(findGiftReward('1', 'Rose')?.key).toBe('rosa');
    expect(findGiftReward('1', 'ROSA')?.key).toBe('rosa');
    expect(findGiftReward('1', 'Red Rose')?.key).toBe('rosa-vermelha');
    expect(findGiftReward('1', 'Doughnut')?.key).toBe('rosquinha');
    expect(findGiftReward('1', 'Coração de  Diamante')?.key).toBe('coracao-diamante');
    expect(findGiftReward('1', 'Galaxy')).toBeUndefined();
    const withId = [{ ...GIFT_REWARDS[4], giftIds: ['9999'] }];
    expect(findGiftReward('9999', 'qualquer nome', withId)?.key).toBe('capivara');
    expect(foldName('  Coração  DE Diamante ')).toBe('coracao de diamante');
  });
});

describe('GiftRewardProcessor', () => {
  it('multiplica por unidade: 10 rosas = 30 maçãs; dinossauro = bombas', () => {
    const p = new GiftRewardProcessor();
    expect(p.process(gift('Rose', { repeatCount: 10 }), 0)).toMatchObject({ result: 'applied', units: 10, items: 30 });
    expect(p.process(gift('Dinosaur'), 0)).toMatchObject({ result: 'applied', items: 30, reward: { action: 'BOMB' } });
  });

  it('combo: só a diferença vira itens; fim repetido e duplicados não duplicam', () => {
    const p = new GiftRewardProcessor();
    const s = { streakable: true, repeatEnd: false, groupId: 'c1' };
    const a = p.process(gift('Rose', { ...s, repeatCount: 1 }), 0);
    const b = p.process(gift('Rose', { ...s, repeatCount: 4 }), 0);
    const dupEv = gift('Rose', { ...s, repeatCount: 4 });
    const c = p.process(dupEv, 0);
    const d = p.process(dupEv, 0);
    const e = p.process(gift('Rose', { ...s, repeatCount: 10, repeatEnd: true }), 0);
    const f = p.process(gift('Rose', { ...s, repeatCount: 10, repeatEnd: true }), 0);
    const total = [a, b, c, d, e, f].reduce((n, x) => n + (x.result === 'applied' ? x.items : 0), 0);
    expect(total).toBe(30);
  });

  it('presente não configurado e mensagens anteriores à conexão são ignorados', () => {
    const p = new GiftRewardProcessor();
    expect(p.process(gift('Galaxy'), 0)).toEqual({ result: 'ignored', reason: 'unknown' });
    p.startSession(2_000_000);
    expect(p.process(gift('Rose', { at: 1_000_000 }), 2_000_000)).toEqual({ result: 'ignored', reason: 'historical' });
  });
});

describe('fila de inserção', () => {
  it('libera poucos itens por passo e respeita o intervalo', () => {
    const q = new RewardQueue({ ...GIFT_PACING, itemsPerStep: 3, stepMs: 250 });
    q.push('apple', 300, 's');
    const out: number[] = [];
    const go = (t: number) => q.tick(t, { apples: 0, bombs: 0 }, (_k, n) => out.push(n));
    go(0);
    go(100); // antes do intervalo
    go(250);
    expect(out).toEqual([3, 3]);
    expect(q.size).toBe(294);
  });

  it('não inunda o tabuleiro: para quando atinge o limite por tipo; bombas não seguram maçãs', () => {
    const q = new RewardQueue({ ...GIFT_PACING, itemsPerStep: 5, stepMs: 0, maxBombsOnBoard: 12, maxApplesOnBoard: 60 });
    q.push('bomb', 90, 's');
    q.push('apple', 10, 's');
    const got: Array<[string, number]> = [];
    q.tick(0, { apples: 0, bombs: 12 }, (k, n) => got.push([k, n])); // bombas no limite
    expect(got).toEqual([['apple', 5]]);
    q.tick(1, { apples: 60, bombs: 12 }, (k, n) => got.push([k, n])); // tudo no limite
    expect(got).toHaveLength(1);
    q.tick(2, { apples: 0, bombs: 10 }, (k, n) => got.push([k, n]));
    expect(got[1]).toEqual(['bomb', 2]);
  });

  it('teto da fila: excedente é descartado e contado', () => {
    const q = new RewardQueue({ ...GIFT_PACING, maxPending: 100 });
    expect(q.push('apple', 300, 's')).toBe(100);
    expect(q.dropped).toBe(200);
  });
});

describe('LiveController — presentes com a chave', () => {
  const setup = () => {
    const engine = createGame({ seed: 8, ...INSTANT, specialEventsEnabled: false });
    const feed: string[] = [];
    const live = new LiveController({
      dispatch: (c) => engine.dispatch(c),
      tracker: new SupporterTracker(),
      highlights: new HighlightQueue(),
      onGift: ({ giftName, items }) => feed.push(`${giftName} +${items}`),
    });
    live.setMode('TIKTOK_LIVE');
    const viewer = () => {
      const c = countByOrigin(engine.getState());
      return { apples: c.giftApples, bombs: c.giftBombs };
    };
    const drain = (steps = 400) => {
      for (let i = 1; i <= steps; i++) {
        const s = engine.getState();
        live.tickRewards(i * 1000, { apples: s.apples.size, bombs: s.bombs.size, playing: true });
      }
    };
    return { engine, live, feed, viewer, drain };
  };

  it('desligada (padrão): presente não gera itens nem fila', () => {
    const { live, viewer, drain } = setup();
    expect(DEFAULT_INTERACTIONS.giftRewardsEnabled).toBe(false);
    live.handleServer({ kind: 'event', event: gift('Rose', { repeatCount: 10 }) });
    drain(5);
    expect(viewer()).toEqual({ apples: 0, bombs: 0 });
    expect(live.rewardQueue.size).toBe(0);
    expect(live.history[0].summary).toMatch(/presentes desligados/);
  });

  it('ligada: rosa entra pela fila aos poucos; comandos do chat continuam iguais', () => {
    const { engine, live, viewer, drain, feed } = setup();
    live.setSettings({ ...DEFAULT_INTERACTIONS, giftRewardsEnabled: true });
    live.handleServer({ kind: 'event', event: gift('Rose', { repeatCount: 10 }) });
    expect(viewer().apples).toBe(0); // ainda na fila
    expect(live.rewardQueue.size).toBe(30);
    live.handleServer({ kind: 'event', event: { type: 'chat', eventId: 'c1', origin: 'REAL', at: Date.now(), user: { userId: 'u9', username: 'x', displayName: 'X' }, comment: '!maca' } });
    expect(viewer().apples).toBe(3); // comando do chat: direto, como antes
    drain();
    // Tudo que saiu da fila está no tabuleiro; o resto aguarda o limite de maçãs no tabuleiro.
    expect(viewer().apples + live.rewardQueue.size).toBe(33);
    expect(viewer().apples).toBeGreaterThan(3);
    expect(engine.getState().apples.size).toBeLessThanOrEqual(GIFT_PACING.maxApplesOnBoard);
    expect(feed).toEqual(['Rosa +30']);
  });

  it('desligar no meio esvazia a fila; presente desconhecido é registrado com nome e id', () => {
    const { live, drain, viewer } = setup();
    live.setSettings({ ...DEFAULT_INTERACTIONS, giftRewardsEnabled: true });
    live.handleServer({ kind: 'event', event: gift('Capybara') });
    live.handleServer({ kind: 'event', event: gift('Galaxy', { giftId: '5000' }) });
    expect(live.history[0].summary).toMatch(/não configurado: "Galaxy" \(id 5000\)/);
    live.setSettings({ ...DEFAULT_INTERACTIONS, giftRewardsEnabled: false });
    drain();
    expect(viewer().bombs).toBe(0);
  });

  it('fila só anda com a partida em andamento', () => {
    const { live, viewer } = setup();
    live.setSettings({ ...DEFAULT_INTERACTIONS, giftRewardsEnabled: true });
    live.handleServer({ kind: 'event', event: gift('Rose') });
    live.tickRewards(10_000, { apples: 0, bombs: 0, playing: false });
    expect(viewer().apples).toBe(0);
    live.tickRewards(20_000, { apples: 0, bombs: 0, playing: true });
    expect(viewer().apples).toBe(3);
  });

  it('configurações antigas (sem o campo) continuam válidas e ficam desligadas', () => {
    const { giftRewardsEnabled: _g, ...old } = DEFAULT_INTERACTIONS;
    void _g;
    expect(validateInteractionSettings(old)).toMatchObject({ giftRewardsEnabled: false });
    expect(validateInteractionSettings({ ...old, giftRewardsEnabled: 'sim' })).toBeNull();
  });
});
