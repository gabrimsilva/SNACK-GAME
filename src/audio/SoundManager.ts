import {
  synthesizeCountTick,
  synthesizeCrunch,
  synthesizeExplosion,
  synthesizeGo,
  synthesizeSpecial,
  synthesizeVictory,
} from './crunch';

/** Subconjunto da Web Audio API usado aqui (permite simular nos testes). */
export interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: unknown;
  resume(): Promise<void>;
  createGain(): GainNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): BufferSourceLike;
}
export interface GainNodeLike {
  gain: { value: number };
  connect(dest: unknown): unknown;
}
export interface AudioBufferLike {
  getChannelData(ch: number): Float32Array;
}
export interface BufferSourceLike {
  buffer: AudioBufferLike | null;
  playbackRate: { value: number };
  onended: (() => void) | null;
  connect(dest: unknown): unknown;
  start(when?: number): void;
}

export interface SoundSettings {
  volume: number;
  muted: boolean;
}

export interface SoundPlayer {
  playEat(): boolean;
  playImpact?(): boolean;
  play?(kind: SoundKind): boolean;
}

export type SoundKind = 'eat' | 'impact' | 'tick' | 'go' | 'victory' | 'special';

/** Volume relativo de cada efeito (0..1), aplicado sobre o volume geral. */
export const DEFAULT_KIND_VOLUME: Record<SoundKind, number> = {
  eat: 1,
  impact: 0.8,
  tick: 0.45,
  go: 0.55,
  victory: 0.7,
  special: 0.6,
};

const EAT_VARIANTS = 8;
const IMPACT_VARIANTS = 3;
const MAX_VOICES = 24;
const STORAGE_KEY = 'snake-live-ai:sound';

function defaultFactory(): AudioContextLike | null {
  const Ctor =
    typeof window !== 'undefined'
      ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  return Ctor ? (new Ctor({ latencyHint: 'interactive' }) as unknown as AudioContextLike) : null;
}

/**
 * Gerenciador de áudio:
 * - contexto criado apenas após interação do usuário (`unlock`), respeitando
 *   as regras de autoplay dos navegadores;
 * - sons pré-sintetizados em buffers → disparo imediato, sem latência de I/O;
 * - cada disparo cria uma nova fonte → reproduções sobrepostas sem cortes;
 * - variações (8 mordidas diferentes, afinação e ganho levemente sorteados)
 *   e mixagem por voz (várias mordidas seguidas não estouram nem cansam).
 */
export class SoundManager implements SoundPlayer {
  private ctx: AudioContextLike | null = null;
  private master: GainNodeLike | null = null;
  private buffers: Record<SoundKind, AudioBufferLike[]> = { eat: [], impact: [], tick: [], go: [], victory: [], special: [] };
  private voices = 0;
  private variant: Record<SoundKind, number> = { eat: 0, impact: 0, tick: 0, go: 0, victory: 0, special: 0 };
  /** Volume por tipo de efeito (configurável). */
  readonly kindVolume: Record<SoundKind, number> = { ...DEFAULT_KIND_VOLUME };
  readonly played: Record<SoundKind, number> = { eat: 0, impact: 0, tick: 0, go: 0, victory: 0, special: 0 };
  private settings: SoundSettings;
  private listeners = new Set<() => void>();
  /** Contadores para diagnóstico e testes. */
  readonly counters = { requested: 0, played: 0, dropped: 0, impacts: 0 };

  constructor(
    private readonly factory: () => AudioContextLike | null = defaultFactory,
    initial?: Partial<SoundSettings>,
    private readonly persist = true,
  ) {
    this.settings = { volume: 0.7, muted: false, ...(persist ? loadSettings() : {}), ...initial };
  }

  get unlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get volume(): number {
    return this.settings.volume;
  }

  get muted(): boolean {
    return this.settings.muted;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Deve ser chamado a partir de um gesto do usuário (clique/tecla). */
  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        this.ctx = this.factory();
        if (!this.ctx) return false;
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.applyGain();
        const make = (data: Float32Array) => {
          const buf = this.ctx!.createBuffer(1, data.length, this.ctx!.sampleRate);
          buf.getChannelData(0).set(data);
          return buf;
        };
        const sr = this.ctx.sampleRate;
        this.buffers = {
          eat: Array.from({ length: EAT_VARIANTS }, (_, v) => make(synthesizeCrunch(sr, v + 1))),
          impact: Array.from({ length: IMPACT_VARIANTS }, (_, v) => make(synthesizeExplosion(sr, v + 1))),
          tick: [make(synthesizeCountTick(sr))],
          go: [make(synthesizeGo(sr))],
          victory: [make(synthesizeVictory(sr))],
          special: [make(synthesizeSpecial(sr))],
        };
      }
      if (this.ctx.state !== 'running') await this.ctx.resume();
    } catch (err) {
      console.warn('[audio] não foi possível ativar o áudio', err);
    }
    this.emit();
    return this.unlocked;
  }

  setVolume(v: number): void {
    this.settings.volume = Math.max(0, Math.min(1, v));
    if (this.settings.volume > 0 && this.settings.muted) this.settings.muted = false;
    this.applyGain();
    this.save();
  }

  setMuted(m: boolean): void {
    this.settings.muted = m;
    this.applyGain();
    this.save();
  }

  toggleMute(): void {
    this.setMuted(!this.settings.muted);
  }

  /** Mordida crocante — imediata. Retorna true se o som foi agendado. */
  playEat(): boolean {
    this.counters.requested++;
    return this.play('eat', 0.93 + Math.random() * 0.15, 0.85 + Math.random() * 0.15);
  }

  /** Explosão ao consumir bomba. */
  playImpact(): boolean {
    const ok = this.play('impact', 0.95 + Math.random() * 0.1, 1);
    if (ok) this.counters.impacts++;
    return ok;
  }

  setKindVolume(kind: SoundKind, v: number): void {
    this.kindVolume[kind] = Math.max(0, Math.min(1, v));
  }

  /** Dispara qualquer efeito pelo tipo. */
  play(kind: SoundKind, rate = 1, gain = 1): boolean {
    const ctx = this.ctx;
    const list = this.buffers[kind];
    if (!ctx || !this.master || ctx.state !== 'running' || this.settings.muted || this.settings.volume === 0) {
      return false;
    }
    if (list.length === 0) return false;
    if (this.voices >= MAX_VOICES) {
      this.counters.dropped++;
      return false;
    }
    const src = ctx.createBufferSource();
    src.buffer = list[this.variant[kind]];
    this.variant[kind] = (this.variant[kind] + 1) % list.length;
    src.playbackRate.value = rate;
    // Mixagem por voz: com várias sobrepostas, cada uma fica um pouco mais baixa.
    const voiceGain = ctx.createGain();
    voiceGain.gain.value = (gain * this.kindVolume[kind]) / Math.sqrt(1 + 0.35 * this.voices);
    src.connect(voiceGain);
    voiceGain.connect(this.master);
    this.voices++;
    src.onended = () => {
      this.voices = Math.max(0, this.voices - 1);
    };
    src.start(ctx.currentTime);
    if (kind === 'eat') this.counters.played++;
    this.played[kind]++;
    return true;
  }

  private applyGain(): void {
    if (this.master) this.master.gain.value = this.settings.muted ? 0 : this.settings.volume;
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private save(): void {
    if (!this.persist) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* armazenamento indisponível: segue só em memória */
    }
  }
}

function loadSettings(): Partial<SoundSettings> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<SoundSettings>;
    const out: Partial<SoundSettings> = {};
    if (typeof parsed.volume === 'number') out.volume = Math.max(0, Math.min(1, parsed.volume));
    if (typeof parsed.muted === 'boolean') out.muted = parsed.muted;
    return out;
  } catch {
    return {};
  }
}
