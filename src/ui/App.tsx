import { useEffect, useLayoutEffect, useState } from 'react';
import { AdminDrawer } from './AdminDrawer';
import { ControlPanel } from './ControlPanel';
import { ViewerHighlight } from './ViewerHighlight';
import { EventFeed } from './EventFeed';
import { FlowOverlay } from './FlowOverlay';
import type { InteractionSettings } from '../integration/liveProtocol';
import { Stage, useStageMetrics } from './Stage';
import { openStreamWindow, streamParams } from './streamWindow';
import { StatsBar } from './StatsBar';
import { useGameEngine } from './useGameEngine';

/** Tabuleiro (pixels do palco 1080x1920): normal e modo transmissão (largura total). */
const BOARD_CSS = 960;
const STREAM_BOARD_CSS = 1032;
/** Limites da resolução interna do canvas (pixels físicos). */
const CANVAS_MIN_PX = 256;
const CANVAS_MAX_PX = 4096;

/**
 * Raiz: o jogo roda numa única janela por vez. Ao abrir a janela exclusiva de
 * transmissão, esta aba libera o jogo (sem duas partidas simultâneas).
 */
export function App() {
  const [handedOff, setHandedOff] = useState<Window | null>(null);
  if (handedOff) return <HandedOff win={handedOff} onReturn={() => setHandedOff(null)} />;
  return (
    <Stage>
      <Game onHandOff={setHandedOff} />
    </Stage>
  );
}

function Game({ onHandOff }: { onHandOff: (w: Window) => void }) {
  const [showPath, setShowPath] = useState(false);
  const [streamMode, setStreamMode] = useState(() => streamParams().live);
  const { scale, dpr } = useStageMetrics();
  const boardCss = streamMode ? STREAM_BOARD_CSS : BOARD_CSS;
  // Canvas 1:1 com os pixels físicos que o tabuleiro ocupa na tela: sem
  // ampliação (desfoque) nem redução (serrilhado) pelo navegador.
  const canvasPixels = Math.min(CANVAS_MAX_PX, Math.max(CANVAS_MIN_PX, Math.round(boardCss * scale * dpr)));
  // Tamanho CSS que corresponde a exatamente `canvasPixels` pixels físicos.
  const canvasCss = canvasPixels / (scale * dpr);
  const {
    canvasRef,
    hud,
    feed,
    dispatch,
    liveOn,
    toggleLive,
    simulateOne,
    audio,
    results,
    resultsTotalMs,
    calmEffects,
    toggleCalmEffects,
    live,
    tracker,
    liveMode,
    setLiveMode,
    highlight,
  } = useGameEngine(canvasPixels, boardCss, showPath);
  const [adminOpen, setAdminOpen] = useState(false);

  // Janela de transmissão aberta com ?modo=tiktok já entra no modo TIKTOK LIVE.
  useEffect(() => {
    if (streamParams().mode === 'TIKTOK_LIVE') setLiveMode('TIKTOK_LIVE');
  }, [setLiveMode]);

  const openWindow = () => {
    const w = openStreamWindow(liveMode);
    if (w) onHandOff(w);
    else window.alert('O navegador bloqueou a janela. Permita pop-ups para localhost ou use: npm run janela');
  };

  // Encaixa o canvas na grade de pixels físicos: com escala fracionária ele
  // poderia começar em meio pixel e o navegador reamostraria o tabuleiro.
  useLayoutEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    c.style.transform = '';
    const r = c.getBoundingClientRect();
    const fx = r.left * dpr - Math.round(r.left * dpr);
    const fy = r.top * dpr - Math.round(r.top * dpr);
    const k = scale * dpr; // pixels físicos por pixel do palco
    if (Math.abs(fx) > 0.01 || Math.abs(fy) > 0.01) c.style.transform = `translate(${-fx / k}px, ${-fy / k}px)`;
  }, [canvasRef, scale, dpr, streamMode, canvasCss]);

  // No modo transmissão: só eventos reais (nada de testes/simulação na tela).
  const shownFeed = streamMode ? feed.filter((f) => !f.test) : feed;
  const shownHighlight = streamMode && highlight?.origin !== 'REAL' ? null : highlight;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStreamMode(false);
        setAdminOpen(false);
      }
      if (e.key === ' ') dispatch({ type: 'TOGGLE_PAUSE' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  return (
    <>
      <div
        className={`flex h-full flex-col text-white ${streamMode ? 'px-[24px] pt-[28px] pb-[24px]' : 'px-[60px] pt-[40px] pb-[40px]'}`}
      >
        {/* Cabeçalho */}
        <header className="mb-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="title-gold text-[66px] font-black leading-none tracking-tight">SNAKE LIVE</h1>
            <p className="mt-1.5 text-[25px] leading-tight text-white/60">Será que a cobrinha consegue preencher todo o tabuleiro?</p>
            <FreeCommandsHint settings={live.settings} />
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span className={`rounded-xl px-3 py-1 text-[22px] font-black tracking-widest ${liveOn || live.status?.state === 'CONNECTED' ? 'live-pulse bg-rose-600' : 'bg-white/10 text-white/50'}`}>
              ● LIVE
            </span>
            <span className="text-[18px] text-white/40">recorde: {hud.bestLength}</span>
            {!streamMode && (
            <div className="flex items-center gap-2">
              <button
                onClick={openWindow}
                className="rounded-lg bg-white/10 px-2 py-0.5 text-[18px] text-white/70 hover:bg-white/20"
                title="Abrir o jogo numa janela exclusiva 9:16 para captura"
              >
                ⧉ Janela 9:16
              </button>
              <button
                onClick={toggleCalmEffects}
                className={`rounded-lg px-2 py-0.5 text-[18px] ${calmEffects ? 'bg-white/10 text-white/40' : 'bg-white/10 text-white/70 hover:bg-white/20'}`}
                title="Ativar/desativar flashes e tremores"
              >
                {calmEffects ? '⚡ off' : '⚡ on'}
              </button>
              <AudioControls audio={audio} />
            </div>
            )}
          </div>
        </header>

        <StatsBar hud={hud} />

        {/* Tabuleiro */}
        <div className="relative mt-5 self-center" style={{ width: boardCss, height: boardCss }}>
          <div className="board-frame absolute -inset-3 rounded-[36px]" />
          <canvas
            ref={canvasRef}
            className="relative block rounded-[26px]"
            style={{ width: canvasCss, height: canvasCss }}
          />
          <FlowOverlay
            hud={hud}
            results={results}
            resultsTotalMs={resultsTotalMs}
            onNext={() => dispatch({ type: 'SKIP_RESULTS' })}
          />
          {hud.paused && (
            <Overlay>
              <div className="text-[90px] font-black text-white/90">PAUSADO</div>
            </Overlay>
          )}
        </div>

        {/* Rodapé */}
        <div className={`${streamMode ? 'mt-6 gap-2' : 'mt-6 gap-3'} flex flex-1 flex-col overflow-hidden`}>
          <ViewerHighlight item={shownHighlight} />
          <EventFeed items={shownFeed} rows={streamMode ? 2 : 1} placeholder={!streamMode} />
          {/* Área exclusiva do avatar/facecam (fonte independente no OBS). Fica vazia aqui. */}
          {streamMode && <div data-reserved="avatar" className="mt-1 min-h-0 flex-1" />}
          {!streamMode && (
            <ControlPanel
              liveMode={liveMode}
              onAdmin={() => setAdminOpen(true)}
              hud={hud}
              dispatch={dispatch}
              liveOn={liveOn}
              toggleLive={toggleLive}
              simulateOne={simulateOne}
              showPath={showPath}
              setShowPath={setShowPath}
              onStreamMode={() => setStreamMode(true)}
            />
          )}
        </div>
      </div>
      {adminOpen && !streamMode && (
        <AdminDrawer live={live} tracker={tracker} mode={liveMode} setMode={setLiveMode} onClose={() => setAdminOpen(false)} />
      )}
      {streamMode && (
        <button
          onClick={() => setStreamMode(false)}
          className="absolute right-4 bottom-4 rounded-lg px-3 py-1 text-[16px] text-white/70 opacity-0 hover:bg-white/10 hover:opacity-100"
          title="Sair do modo live (Esc)"
        >
          controles
        </button>
      )}
      {streamParams().fps && <FpsMeter canvasPixels={canvasPixels} />}
      {streamMode && streamParams().guides && <LayoutGuides />}
    </>
  );
}

/** Indicação discreta das interações gratuitas (mesmas para todos), legível no celular. */
function FreeCommandsHint({ settings }: { settings: InteractionSettings }) {
  if (!settings.commandsEnabled) return null;
  return (
    <p
      data-hint="comandos"
      className="mt-2 inline-block rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1 text-[25px] leading-tight text-white/70"
    >
      💬 comente <b className="text-amber-200">!maçã</b> +{settings.applesPerCommand} 🍎 ou{' '}
      <b className="text-amber-200">!bomba</b> +{settings.bombsPerCommand} 💣 · 1 a cada {Math.round(settings.userCooldownMs / 1000)} s
    </p>
  );
}

/**
 * Guias de enquadramento (?live=1&guias=1) — só para posicionar fontes no OBS.
 * Mostra a área do avatar (com coordenadas no canvas 1080×1920 do OBS) e as
 * regiões que a interface do TikTok costuma cobrir (aproximadas: variam por
 * aparelho e versão do app). Nunca aparece sem o parâmetro.
 */
const TIKTOK_ZONES: Array<{ label: string; x: number; y: number; w: number; h: number }> = [
  { label: 'perfil / espectadores', x: 0, y: 0, w: 1080, h: 150 },
  { label: 'comentários', x: 0, y: 1330, w: 760, h: 470 },
  { label: 'botões', x: 940, y: 1150, w: 140, h: 650 },
  { label: 'campo de mensagem', x: 0, y: 1800, w: 1080, h: 120 },
];

function LayoutGuides() {
  const { scale } = useStageMetrics();
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = document.querySelector('[data-reserved="avatar"]');
      const stage = document.querySelector('[data-stage]');
      if (!el || !stage) return;
      const r = el.getBoundingClientRect();
      const s = stage.getBoundingClientRect();
      const k = s.width / 1080; // pixels da tela por pixel do palco
      setBox({ x: Math.round((r.left - s.left) / k), y: Math.round((r.top - s.top) / k), w: Math.round(r.width / k), h: Math.round(r.height / k) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [scale]);
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {TIKTOK_ZONES.map((z) => (
        <div
          key={z.label}
          className="absolute border border-rose-400/50 bg-rose-500/10 p-1 text-[16px] text-rose-200/80"
          style={{ left: z.x, top: z.y, width: z.w, height: z.h }}
        >
          TikTok (aprox.): {z.label}
        </div>
      ))}
      {box && (
        <div
          data-guide="avatar"
          className="absolute flex items-center justify-center border-4 border-dashed border-cyan-300/80 bg-cyan-400/10 text-center text-[26px] font-bold text-cyan-100"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        >
          Área do avatar · x {box.x}, y {box.y} · {box.w}×{box.h}
        </div>
      )}
    </div>
  );
}

/** Aba que entregou o jogo à janela de transmissão. */
function HandedOff({ win, onReturn }: { win: Window; onReturn: () => void }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setClosed(win.closed), 1000);
    return () => clearInterval(t);
  }, [win]);
  return (
    <div className="stage-bg fixed inset-0 flex flex-col items-center justify-center gap-6 p-8 text-center text-white">
      <h1 className="title-gold text-5xl font-black">SNAKE LIVE</h1>
      <p className="max-w-xl text-xl text-white/70">
        {closed
          ? 'A janela de transmissão foi fechada.'
          : 'O jogo está rodando na janela de transmissão. Capture essa janela no TikTok LIVE Studio. Para configurar, pressione Esc nela (mostra os controles).'}
      </p>
      <button
        className="rounded-xl bg-amber-400 px-5 py-2 text-lg font-bold text-black"
        onClick={() => {
          if (!win.closed) win.close();
          onReturn();
        }}
      >
        Trazer o jogo de volta para esta aba
      </button>
    </div>
  );
}

/** Diagnóstico (?fps=1): quadros por segundo e resolução real do canvas. */
function FpsMeter({ canvasPixels }: { canvasPixels: number }) {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let t0 = performance.now();
    const tick = (now: number) => {
      frames++;
      if (now - t0 >= 1000) {
        setFps(Math.round((frames * 1000) / (now - t0)));
        frames = 0;
        t0 = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const dpr = window.devicePixelRatio || 1;
  return (
    <div data-fps={fps} className="absolute left-2 top-2 z-50 rounded bg-black/70 px-2 py-1 font-mono text-[16px] text-emerald-300">
      {fps} FPS · canvas {canvasPixels}px · janela {Math.round(window.innerWidth * dpr)}×{Math.round(window.innerHeight * dpr)} px físicos · dpr {dpr}
    </div>
  );
}

function AudioControls({ audio }: { audio: ReturnType<typeof useGameEngine>['audio'] }) {
  if (!audio.unlocked) {
    return (
      <button
        onClick={audio.unlock}
        className="rounded-xl border border-amber-300/30 bg-amber-400/10 px-3 py-1 text-[20px] text-amber-200 hover:bg-amber-400/20"
      >
        🔈 Ativar som
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 text-[20px] text-white/60">
      <button
        onClick={audio.toggleMute}
        className="rounded-lg bg-white/10 px-2 py-0.5 hover:bg-white/20"
        title={audio.muted ? 'Ativar som' : 'Silenciar'}
      >
        {audio.muted || audio.volume === 0 ? '🔇' : '🔊'}
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={audio.muted ? 0 : Math.round(audio.volume * 100)}
        onChange={(e) => audio.setVolume(Number(e.target.value) / 100)}
        className="w-36 accent-amber-400"
        aria-label="Volume"
      />
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="fade-in absolute inset-0 flex flex-col items-center justify-center rounded-[26px] bg-black/60 backdrop-blur-sm">
      {children}
    </div>
  );
}
