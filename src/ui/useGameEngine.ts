import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameEngine } from '../engine/GameEngine';
import type { AIMode, EndReason, FlowState, GameCommand, Phase, SpecialKind } from '../engine/types';
import { bindGameAudio } from '../audio/gameAudio';
import { SoundManager } from '../audio/SoundManager';
import { countByOrigin } from '../engine/naturalSpawner';
import { createGame } from '../game';
import { buildRoundResults, type RoundResults } from '../integration/roundResults';
import { SimulatedLiveSource } from '../integration/SimulatedLiveSource';
import { SupporterTracker } from '../integration/supporters';
import { HighlightQueue, type Highlight } from '../integration/HighlightQueue';
import { LiveController } from '../integration/LiveController';
import type { LiveMode } from '../integration/liveProtocol';
import { CanvasRenderer } from '../render/CanvasRenderer';
import { EffectsController } from '../render/effects';
import { FloatingScores } from '../render/FloatingScores';
import { UI_CONFIG } from './uiConfig';

export interface HudSnapshot {
  wins: number;
  losses: number;
  applesTotal: number;
  roundApples: number;
  roundScore: number;
  roundBombs: number;
  round: number;
  timeMs: number;
  length: number;
  boardSize: number;
  bestLength: number;
  apples: number;
  bombs: number;
  giftApples: number;
  giftBombs: number;
  queuedApples: number;
  queuedBombs: number;
  mode: AIMode;
  phase: Phase;
  endReason: EndReason | null;
  paused: boolean;
  tps: number;
  flow: FlowState;
  /** 3, 2, 1, 0 (= GO!) durante a contagem; null fora dela. */
  countdown: number | null;
  flowRemainingMs: number;
  special: SpecialKind | null;
  specialPending: number;
  nextSpecialInMs: number;
  nextSpecialKind: SpecialKind;
  endgame: boolean;
}

export interface FeedItem {
  id: number;
  /** Avisos temporários (ex.: item especial no tabuleiro) — removidos quando deixam de valer. */
  key?: string;
  user: string;
  text: string;
  effect: string;
  tone: 'apple' | 'bomb' | 'info' | 'win' | 'loss';
  /** Evento simulado/de teste — oculto no modo transmissão. */
  test?: boolean;
}

const HUD_INTERVAL_MS = 100;
const FEED_MAX = 6;

function snapshot(engine: GameEngine): HudSnapshot {
  const s = engine.getState();
  let qa = 0;
  for (const k of s.queue) if (k === 'apple') qa++;
  const origins = countByOrigin(s);
  const sp = engine.specials.snapshot();
  return {
    wins: s.stats.wins,
    losses: s.stats.losses,
    applesTotal: s.stats.applesTotal,
    roundApples: s.roundApples,
    roundScore: s.roundScore,
    roundBombs: s.roundBombs,
    round: s.stats.rounds,
    timeMs: s.roundTimeMs,
    length: s.snake.length,
    boardSize: engine.grid.size,
    bestLength: s.stats.bestLength,
    apples: s.apples.size,
    bombs: s.bombs.size,
    giftApples: origins.giftApples,
    giftBombs: origins.giftBombs,
    queuedApples: qa,
    queuedBombs: s.queue.length - qa,
    mode: s.lastDecision?.mode ?? 'none',
    phase: s.phase,
    endReason: s.endReason,
    paused: s.paused,
    tps: s.config.ticksPerSecond,
    flow: s.flow,
    countdown: engine.countdownValue(),
    flowRemainingMs: engine.flowRemainingMs(),
    special: s.special?.kind ?? null,
    specialPending: sp.pending.length,
    nextSpecialInMs: Math.max(0, sp.nextAtMs - sp.activeMs),
    nextSpecialKind: sp.nextKind,
    endgame: s.endgameActive,
  };
}

/**
 * Faz a ponte entre o motor (TS puro) e o React: um único loop com
 * requestAnimationFrame (motor + renderização + efeitos) e um "snapshot"
 * do HUD ~10x por segundo. Nenhum setTimeout controla o jogo.
 */
/**
 * @param canvasPixels resolução interna do canvas (pixels físicos ocupados na tela)
 * @param boardCss     tamanho do tabuleiro em pixels do palco 1080x1920
 */
export function useGameEngine(canvasPixels: number, boardCss: number, showPath: boolean) {
  const engineRef = useRef<GameEngine | null>(null);
  if (!engineRef.current) engineRef.current = createGame({ seed: Date.now() & 0xffffffff });
  const engine = engineRef.current;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const floatingRef = useRef<FloatingScores | null>(null);
  if (!floatingRef.current) {
    floatingRef.current = new FloatingScores({
      durationMs: UI_CONFIG.floatingScoreDurationMs,
      riseCells: UI_CONFIG.floatingScoreRiseCells,
    });
  }
  const floating = floatingRef.current;
  const effectsRef = useRef<EffectsController | null>(null);
  if (!effectsRef.current) effectsRef.current = new EffectsController({ ...UI_CONFIG.effects });
  const effects = effectsRef.current;
  const trackerRef = useRef<SupporterTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new SupporterTracker();
  const tracker = trackerRef.current;
  const highlightsRef = useRef<HighlightQueue | null>(null);
  if (!highlightsRef.current) highlightsRef.current = new HighlightQueue(UI_CONFIG.highlightDurationMs);
  const highlights = highlightsRef.current;
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [, setLiveTick] = useState(0);

  const showPathRef = useRef(showPath);
  showPathRef.current = showPath;

  const [hud, setHud] = useState<HudSnapshot>(() => snapshot(engine));
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [liveOn, setLiveOn] = useState(false);
  const [results, setResults] = useState<RoundResults | null>(null);
  const [calmEffects, setCalmEffects] = useState(false);
  const feedSeq = useRef(0);

  const pushFeed = useCallback((item: Omit<FeedItem, 'id'>) => {
    setFeed((f) => [{ ...item, id: ++feedSeq.current }, ...f].slice(0, FEED_MAX));
  }, []);

  // Integração TikTok LIVE / simulação (modos independentes). Só comandos
  // gratuitos do chat geram itens; presentes não alteram o jogo.
  const liveRef = useRef<LiveController | null>(null);
  if (!liveRef.current) {
    liveRef.current = new LiveController({
      dispatch: (cmd) => engine.dispatch(cmd),
      tracker,
      highlights,
      onCommand: ({ origin, user, action, items }) =>
        pushFeed({
          user: user.displayName,
          text: `pediu ${action === 'APPLE' ? 'maçãs' : 'bombas'}${origin === 'SIMULATED' ? ' (simulado)' : ''}`,
          effect: `+${items} ${action === 'APPLE' ? '🍎' : '💣'}`,
          tone: action === 'APPLE' ? 'apple' : 'bomb',
          test: origin !== 'REAL',
        }),
      onGift: ({ origin, user, giftName, units, action, items }) =>
        pushFeed({
          user: user.displayName,
          text: `enviou ${giftName}${units > 1 ? ` x${units}` : ''}${origin === 'SIMULATED' ? ' (simulado)' : ''}`,
          effect: `+${items} ${action === 'APPLE' ? '🍎' : '💣'}`,
          tone: action === 'APPLE' ? 'apple' : 'bomb',
          test: origin !== 'REAL',
        }),
      initialGiftImages: loadGiftImages(),
      onGiftImage: saveGiftImage,
      onFollow: ({ origin, user }) =>
        pushFeed({
          user: user.displayName,
          text: `obrigado por seguir!${origin === 'SIMULATED' ? ' (simulado)' : ''}`,
          effect: '💛',
          tone: 'info',
          test: origin !== 'REAL',
        }),
    });
  }
  const live = liveRef.current;

  const sourceRef = useRef<SimulatedLiveSource | null>(null);
  const simRunning = useRef(false);

  // Áudio: criado uma vez, ligado aos eventos do motor e desbloqueado
  // no primeiro gesto do usuário (regra de autoplay dos navegadores).
  const soundRef = useRef<SoundManager | null>(null);
  if (!soundRef.current) {
    soundRef.current = new SoundManager();
    for (const [k, v] of Object.entries(UI_CONFIG.soundVolumes)) {
      soundRef.current.setKindVolume(k as keyof typeof UI_CONFIG.soundVolumes, v);
    }
  }
  const sound = soundRef.current;
  const [soundState, setSoundState] = useState(() => ({
    volume: sound.volume,
    muted: sound.muted,
    unlocked: sound.unlocked,
  }));

  useEffect(() => {
    const off = sound.onChange(() =>
      setSoundState({ volume: sound.volume, muted: sound.muted, unlocked: sound.unlocked }),
    );
    const unbind = bindGameAudio(engine.events, sound);
    const unlock = () => {
      void sound.unlock().then((ok) => {
        if (ok) {
          window.removeEventListener('pointerdown', unlock);
          window.removeEventListener('keydown', unlock);
        }
      });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      off();
      unbind();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [engine, sound]);

  // Eventos do motor → efeitos visuais sincronizados (mesmo passo do consumo)
  useEffect(() => {
    const w = engine.grid.width;
    return engine.events.on((ev) => {
      const now = performance.now();
      switch (ev.type) {
        case 'appleEaten':
          floating.add(ev.cell % w, Math.floor(ev.cell / w), ev.points, now);
          break;
        case 'bombEaten': {
          const x = ev.cell % w;
          const y = Math.floor(ev.cell / w);
          effects.bombExplosion(x, y, now); // cor metálica + tremor + flash + partículas
          floating.add(x, y, ev.points, now);
          break;
        }
        case 'specialConsumed': {
          const x = ev.cell % w;
          const y = Math.floor(ev.cell / w);
          if (ev.points !== 0) floating.add(x, y, ev.points, now);
          const n = ev.placed + ev.queued;
          if (ev.kind === 'GOLDEN_APPLE') {
            effects.goldenReward(x, y, now);
            floating.addLabel(x, y, `+${n} 🍎`, '#fde68a', now);
          } else {
            effects.specialBurst(x, y, now);
            floating.addLabel(x, y, `+${n} 💣`, '#fb923c', now);
          }
          break;
        }
        case 'gameOver':
          if (ev.reason === 'victory') effects.celebrate(now, engine.grid.width);
          break;
      }
    });
  }, [engine, floating, effects]);

  // Eventos do motor → resultados, rankings e feed
  useEffect(() => {
    return engine.events.on((ev) => {
      if (ev.type === 'gameOver') {
        setResults(buildRoundResults(ev, tracker, UI_CONFIG.rankingSize));
        const won = ev.phase === 'won';
        pushFeed({
          user: 'Cobrinha',
          text: won ? 'preencheu o tabuleiro!' : `perdeu (${reasonLabel(ev.reason)})`,
          effect: `${ev.length} de tamanho`,
          tone: won ? 'win' : 'loss',
        });
      } else if (ev.type === 'roundStarted') {
        tracker.resetRound();
        setResults(null);
        setFeed((f) => f.filter((it) => it.key !== 'special'));
      } else if (ev.type === 'specialConsumed') {
        setFeed((f) => f.filter((it) => it.key !== 'special'));
        pushFeed({
          user: 'Evento especial',
          text: ev.kind === 'GOLDEN_APPLE' ? 'maçã dourada coletada!' : 'bombas liberadas!',
          effect: ev.kind === 'GOLDEN_APPLE' ? `+${ev.placed + ev.queued} 🍎` : `+${ev.placed + ev.queued} 💣`,
          tone: ev.kind === 'GOLDEN_APPLE' ? 'apple' : 'bomb',
        });
      } else if (ev.type === 'specialSpawned') {
        pushFeed({
          key: 'special',
          user: 'Evento especial',
          text: ev.kind === 'GOLDEN_APPLE' ? 'maçã dourada no tabuleiro!' : 'item gerador de bombas!',
          effect: ev.kind === 'GOLDEN_APPLE' ? '✨🍎' : '✨💣',
          tone: ev.kind === 'GOLDEN_APPLE' ? 'apple' : 'bomb',
        });
      }
    });
  }, [engine, pushFeed, tracker]);

  // Loop principal (único)
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const sizeRef = useRef({ pixels: canvasPixels, boardCss });
  sizeRef.current = { pixels: canvasPixels, boardCss };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new CanvasRenderer(canvas);
    rendererRef.current = renderer;
    renderer.resize(sizeRef.current.pixels);
    let raf = 0;
    let last = performance.now();
    let hudAcc = 0;

    const frame = (now: number) => {
      const dt = now - last;
      last = now;
      engine.update(dt);
      // Fila de inserção dos presentes: poucos itens por vez, só com a partida rodando.
      const st = engine.getState();
      live.tickRewards(now, { apples: st.apples.size, bombs: st.bombs.size, playing: st.flow === 'PLAYING' && !st.paused });
      renderer.render(engine.getState(), engine.getAlpha(), now, {
        showPath: showPathRef.current,
        floating,
        effects,
        pxPerCss: sizeRef.current.pixels / sizeRef.current.boardCss,
      });
      hudAcc += dt;
      if (hudAcc >= HUD_INTERVAL_MS) {
        hudAcc = 0;
        setHud(snapshot(engine));
        const h = highlights.current(now);
        setHighlight((prev) => (prev?.id === h?.id && prev?.items === h?.items ? prev : h ? { ...h } : null));
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      rendererRef.current = null;
    };
  }, [engine, floating, effects, live]);

  // Resolução do canvas acompanha a tela (escala do palco × devicePixelRatio)
  // sem recriar o loop: só a matriz de pixels muda, o desenho é vetorial.
  useEffect(() => {
    rendererRef.current?.resize(canvasPixels);
  }, [canvasPixels]);

  useEffect(() => () => sourceRef.current?.stop(), []);

  // Canal com o backend: status sempre; eventos reais só no modo TIKTOK LIVE.
  useEffect(() => {
    const off = live.onChange(() => setLiveTick((n) => n + 1));
    live.startBackend();
    return () => {
      off();
      live.stopBackend();
    };
  }, [live]);

  const setLiveMode = useCallback(
    (mode: LiveMode) => {
      if (mode === 'TIKTOK_LIVE' && simRunning.current) {
        sourceRef.current?.stop(); // no modo LIVE não há eventos fictícios
        simRunning.current = false;
        setLiveOn(false);
      }
      live.setMode(mode);
    },
    [live],
  );

  const dispatch = useCallback(
    (cmd: GameCommand) => {
      engine.dispatch(cmd);
      setHud(snapshot(engine));
    },
    [engine],
  );

  const toggleLive = useCallback(() => {
    if (live.mode === 'TIKTOK_LIVE') return; // simulação desativada no modo LIVE
    if (simRunning.current) {
      sourceRef.current?.stop();
      simRunning.current = false;
      setLiveOn(false);
    } else {
      sourceRef.current?.stop();
      sourceRef.current = new SimulatedLiveSource({ intervalMs: 1800 });
      sourceRef.current.start((e) => live.recordSimulated(e));
      simRunning.current = true;
      setLiveOn(true);
    }
  }, [live]);

  const simulateOne = useCallback(() => {
    if (live.mode === 'TIKTOK_LIVE') return;
    const src = sourceRef.current ?? (sourceRef.current = new SimulatedLiveSource());
    live.recordSimulated(src.nextEvent());
  }, [live]);

  /** Flashes e tremores podem ser desligados (acessibilidade). */
  const toggleCalmEffects = useCallback(() => {
    setCalmEffects((v) => {
      const calm = !v;
      effects.opts.flashEnabled = !calm && UI_CONFIG.effects.flashEnabled;
      effects.opts.shakeEnabled = !calm && UI_CONFIG.effects.shakeEnabled;
      return calm;
    });
  }, [effects]);

  const audio = {
    ...soundState,
    setVolume: (v: number) => sound.setVolume(v),
    toggleMute: () => sound.toggleMute(),
    unlock: () => void sound.unlock(),
  };

  return {
    canvasRef,
    hud,
    feed,
    dispatch,
    liveOn,
    toggleLive,
    simulateOne,
    audio,
    results,
    resultsTotalMs: engine.getConfig().resultsMs,
    live,
    tracker,
    liveMode: live.mode,
    setLiveMode,
    highlight,
    calmEffects,
    toggleCalmEffects,
  };
}

/** Imagens oficiais dos presentes já vistas (conveniência local do navegador/OBS). */
const GIFT_IMAGES_KEY = 'snake-live:gift-images';

function loadGiftImages(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(GIFT_IMAGES_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v.startsWith('https://')) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function saveGiftImage(key: string, url: string): void {
  try {
    const all = loadGiftImages();
    all[key] = url;
    localStorage.setItem(GIFT_IMAGES_KEY, JSON.stringify(all));
  } catch {
    /* sem armazenamento: a imagem vale só nesta sessão */
  }
}

export function reasonLabel(r: EndReason | null): string {
  switch (r) {
    case 'victory':
      return 'vitória';
    case 'wall':
      return 'bateu na parede';
    case 'self':
      return 'bateu no corpo';
    case 'stalled':
      return 'ficou sem saída';
    default:
      return '';
  }
}
