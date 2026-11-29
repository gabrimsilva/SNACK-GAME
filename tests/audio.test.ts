import { describe, expect, it } from 'vitest';
import {
  synthesizeCountTick,
  synthesizeCrunch,
  synthesizeExplosion,
  synthesizeGo,
  synthesizeImpact,
  synthesizeSpecial,
  synthesizeVictory,
} from '../src/audio/crunch';
import { bindGameAudio } from '../src/audio/gameAudio';
import {
  SoundManager,
  type AudioBufferLike,
  type AudioContextLike,
  type BufferSourceLike,
} from '../src/audio/SoundManager';
import { INSTANT, makeEngine, mutable, setScene } from './helpers';
import { GameEngine } from '../src/engine/GameEngine';
import { ScriptedBrain } from './helpers';

/** AudioContext falso: registra cada fonte criada e quando foi iniciada. */
class FakeAudioContext implements AudioContextLike {
  state = 'suspended';
  currentTime = 1.5;
  sampleRate = 44_100;
  destination = {};
  gainNode = { gain: { value: 1 }, connect: () => undefined };
  started: Array<{ when: number | undefined; rate: number; source: BufferSourceLike }> = [];
  async resume() {
    this.state = 'running';
  }
  gains = 0;
  createGain() {
    // 1º nó = ganho mestre; os demais são ganhos por voz.
    return this.gains++ === 0 ? this.gainNode : { gain: { value: 1 }, connect: () => undefined };
  }
  createBuffer(_ch: number, length: number): AudioBufferLike {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource(): BufferSourceLike {
    const src: BufferSourceLike = {
      buffer: null,
      playbackRate: { value: 1 },
      onended: null,
      connect: () => undefined,
      start: (when?: number) => this.started.push({ when, rate: src.playbackRate.value, source: src }),
    };
    return src;
  }
}

function makeSound(initial = {}) {
  const ctx = new FakeAudioContext();
  const sound = new SoundManager(() => ctx, initial, false);
  return { ctx, sound };
}

describe('síntese do som de mordida', () => {
  it('gera um som curto (100–250 ms), audível e sem clipping', () => {
    const data = synthesizeCrunch(44_100, 1);
    expect(data.length).toBeGreaterThanOrEqual(44_100 * 0.1);
    expect(data.length).toBeLessThanOrEqual(44_100 * 0.25);
    let peak = 0;
    let energy = 0;
    for (const v of data) {
      peak = Math.max(peak, Math.abs(v));
      energy += v * v;
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.5);
    expect(energy).toBeGreaterThan(1);
    expect(Math.abs(data[data.length - 1])).toBeLessThan(0.01); // fade final
  });

  it('é crocante (energia aguda), não uma pancada grave', () => {
    for (const seed of [1, 2, 3, 4]) {
      const data = synthesizeCrunch(44_100, seed);
      // Passa-baixas de 1 polo em ~250 Hz: energia grave / energia total.
      const k = 1 - Math.exp((-2 * Math.PI * 250) / 44_100);
      let lp = 0;
      let low = 0;
      let total = 0;
      for (const v of data) {
        lp += (v - lp) * k;
        low += lp * lp;
        total += v * v;
      }
      expect(low / total).toBeLessThan(0.05);
      // Muitos micro-estalos: alta taxa de cruzamento por zero (textura aguda).
      let zc = 0;
      for (let i = 1; i < data.length; i++) if (data[i - 1] < 0 !== data[i] < 0) zc++;
      expect(zc / (data.length / 44_100)).toBeGreaterThan(2000);
    }
  });

  it('som de impacto é curto e grave (diferente da mordida)', () => {
    const data = synthesizeImpact(44_100, 1);
    expect(data.length / 44_100).toBeGreaterThan(0.15);
    expect(data.length / 44_100).toBeLessThan(0.4);
    let zc = 0;
    for (let i = 1; i < data.length; i++) if (data[i - 1] < 0 !== data[i] < 0) zc++;
    expect(zc / (data.length / 44_100)).toBeLessThan(1500);
  });

  it('é determinística por semente e varia entre sementes', () => {
    expect(synthesizeCrunch(22_050, 3)).toEqual(synthesizeCrunch(22_050, 3));
    expect(synthesizeCrunch(22_050, 3)).not.toEqual(synthesizeCrunch(22_050, 4));
  });
});

describe('SoundManager', () => {
  it('respeita o autoplay: não toca antes do desbloqueio', async () => {
    const { ctx, sound } = makeSound();
    expect(sound.playEat()).toBe(false);
    expect(sound.unlocked).toBe(false);
    expect(await sound.unlock()).toBe(true);
    expect(ctx.state).toBe('running');
    expect(sound.playEat()).toBe(true);
    expect(ctx.started).toHaveLength(1);
  });

  it('dispara imediatamente (no tempo atual do contexto)', async () => {
    const { ctx, sound } = makeSound();
    await sound.unlock();
    sound.playEat();
    expect(ctx.started[0].when).toBe(ctx.currentTime);
    expect(ctx.started[0].source.buffer).not.toBeNull();
  });

  it('permite várias reproduções consecutivas sem esperar a anterior', async () => {
    const { ctx, sound } = makeSound();
    await sound.unlock();
    for (let i = 0; i < 10; i++) expect(sound.playEat()).toBe(true);
    expect(ctx.started).toHaveLength(10);
    expect(new Set(ctx.started.map((s) => s.source)).size).toBe(10);
    // pequenas variações de afinação para não soar repetitivo
    expect(new Set(ctx.started.map((s) => s.rate)).size).toBeGreaterThan(1);
  });

  it('limita vozes simultâneas e libera ao terminar', async () => {
    const { ctx, sound } = makeSound();
    await sound.unlock();
    for (let i = 0; i < 30; i++) sound.playEat();
    expect(ctx.started).toHaveLength(24);
    expect(sound.counters.dropped).toBe(6);
    ctx.started.forEach((s) => s.source.onended?.());
    expect(sound.playEat()).toBe(true);
  });

  it('volume e silenciar controlam o ganho', async () => {
    const { ctx, sound } = makeSound({ volume: 0.5 });
    await sound.unlock();
    expect(ctx.gainNode.gain.value).toBe(0.5); // ganho mestre
    sound.setVolume(0.2);
    expect(ctx.gainNode.gain.value).toBeCloseTo(0.2);
    sound.toggleMute();
    expect(sound.muted).toBe(true);
    expect(ctx.gainNode.gain.value).toBe(0);
    expect(sound.playEat()).toBe(false);
    sound.toggleMute();
    expect(ctx.gainNode.gain.value).toBeCloseTo(0.2);
    sound.setVolume(5);
    expect(sound.volume).toBe(1);
  });

  it('sem Web Audio disponível, falha de forma silenciosa', async () => {
    const sound = new SoundManager(() => null, {}, false);
    expect(await sound.unlock()).toBe(false);
    expect(sound.playEat()).toBe(false);
  });
});

describe('som de impacto da bomba', () => {
  it('toca o impacto ao consumir bomba, no mesmo passo', async () => {
    const { ctx, sound } = makeSound();
    await sound.unlock();
    const e = makeEngine();
    bindGameAudio(e.events, sound);
    setScene(e, { snake: [[5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]], apples: [[9, 9]], bombs: [[6, 0]] });
    e.step('right');
    expect(ctx.started).toHaveLength(1);
    expect(sound.counters.impacts).toBe(1);
    expect(sound.counters.played).toBe(0); // não é mordida
  });
});

describe('áudio sincronizado com o consumo de maçãs', () => {
  it('toca exatamente uma vez, dentro do mesmo passo em que a maçã é comida', async () => {
    const { ctx, sound } = makeSound();
    await sound.unlock();
    const e = makeEngine();
    bindGameAudio(e.events, sound);
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0], [4, 0]] });

    expect(ctx.started).toHaveLength(0);
    e.step('right'); // come (3,0)
    expect(ctx.started).toHaveLength(1);
    e.step('right'); // come (4,0) logo em seguida
    expect(ctx.started).toHaveLength(2);
    e.step('down'); // não come
    expect(ctx.started).toHaveLength(2);
  });

  it('não toca em passos sem consumo nem após desligar', async () => {
    const calls: number[] = [];
    const e = makeEngine();
    const off = bindGameAudio(e.events, { playEat: () => (calls.push(1), true) });
    setScene(e, { snake: [[2, 0], [1, 0], [0, 0]], apples: [[3, 0], [9, 9]] });
    e.step('right');
    expect(calls).toHaveLength(1);
    off();
    setScene(e, { snake: [[2, 1], [1, 1], [0, 1]], apples: [[3, 1]] });
    e.step('right');
    expect(calls).toHaveLength(1);
  });
});

describe('sons da v1.3 (contagem, vitória, explosão, item especial)', () => {
  it('sínteses são curtas, audíveis e sem clipping', () => {
    for (const [fn, maxS] of [
      [() => synthesizeCountTick(44_100), 0.25],
      [() => synthesizeGo(44_100), 0.5],
      [() => synthesizeVictory(44_100), 1.5],
      [() => synthesizeSpecial(44_100), 0.6],
      [() => synthesizeExplosion(44_100, 1), 0.4],
    ] as Array<[() => Float32Array, number]>) {
      const d = fn();
      expect(d.length / 44_100).toBeLessThanOrEqual(maxS);
      let peak = 0;
      for (const v of d) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeGreaterThan(0.3);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it('a mordida continua exclusiva das maçãs; bomba usa explosão', async () => {
    const { sound } = makeSound();
    await sound.unlock();
    const e = makeEngine();
    bindGameAudio(e.events, sound);
    setScene(e, { snake: [[5, 0], [4, 0], [3, 0], [2, 0], [1, 0], [0, 0]], apples: [[9, 9]], bombs: [[6, 0]] });
    e.step('right');
    expect(sound.played.impact).toBe(1);
    expect(sound.played.eat).toBe(0);
  });

  it('contagem 3, 2, 1 toca bipes suaves e o GO! um acorde', async () => {
    const { sound } = makeSound();
    await sound.unlock();
    const e = new GameEngine(
      { naturalSpawn: false, specialEventsEnabled: false, readyMs: 0, countdownFrom: 3, countdownStepMs: 100, goMs: 100 },
      new ScriptedBrain(['down']),
    );
    bindGameAudio(e.events, sound);
    for (let i = 0; i < 8; i++) e.update(50);
    expect(sound.played.tick).toBe(3);
    expect(sound.played.go).toBe(1);
  });

  it('vitória toca a comemoração; maçã dourada toca a mordida; gerador toca o som especial', async () => {
    const { sound } = makeSound();
    await sound.unlock();
    const e = makeEngine({ width: 2, height: 2, specialEventsEnabled: true });
    bindGameAudio(e.events, sound);
    setScene(e, { snake: [[1, 1], [1, 0], [0, 0]], apples: [[0, 1]] });
    e.step('left');
    expect(sound.played.victory).toBe(1);

    const g = makeEngine({ specialEventsEnabled: true });
    bindGameAudio(g.events, sound);
    setScene(g, { snake: [[2, 5], [1, 5], [0, 5]], apples: [[9, 9]] });
    mutable(g).special = { cell: g.grid.idx(3, 5), kind: 'GOLDEN_APPLE', spawnedTick: 0 };
    const eatBefore = sound.played.eat;
    g.step('right');
    expect(sound.played.eat).toBe(eatBefore + 1);
    mutable(g).special = { cell: g.grid.idx(4, 5), kind: 'SPECIAL_BOMB', spawnedTick: 0 };
    g.step('right');
    expect(sound.played.special).toBe(1);
  });

  it('volume por tipo de efeito é configurável', async () => {
    const { sound } = makeSound();
    await sound.unlock();
    sound.setKindVolume('impact', 0.25);
    expect(sound.kindVolume.impact).toBe(0.25);
    sound.setKindVolume('impact', 3);
    expect(sound.kindVolume.impact).toBe(1);
    void INSTANT;
  });
});
