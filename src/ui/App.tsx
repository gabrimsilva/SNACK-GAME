import { useEffect, useState } from 'react';
import { AdminDrawer } from './AdminDrawer';
import { ControlPanel } from './ControlPanel';
import { ViewerHighlight } from './ViewerHighlight';
import { EventFeed } from './EventFeed';
import { FlowOverlay } from './FlowOverlay';
import { Stage } from './Stage';
import { StatsBar } from './StatsBar';
import { useGameEngine } from './useGameEngine';

const BOARD_CSS = 960;
const BOARD_PIXELS = 1440; // resolução interna maior para nitidez

export function App() {
  const [showPath, setShowPath] = useState(false);
  const [streamMode, setStreamMode] = useState(
    () => new URLSearchParams(window.location.search).get('live') === '1',
  );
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
  } = useGameEngine(BOARD_PIXELS, showPath);
  const [adminOpen, setAdminOpen] = useState(false);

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
    <Stage>
      <div className="flex h-full flex-col px-[60px] pt-[56px] pb-[48px] text-white">
        {/* Cabeçalho */}
        <header className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="title-gold text-[88px] font-black leading-none tracking-tight">SNAKE LIVE</h1>
            <p className="mt-3 text-[26px] text-white/50">Mande presentes para alimentar a cobrinha 🍎</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <span className={`rounded-xl px-4 py-1.5 text-[24px] font-black tracking-widest ${liveOn || live.status?.state === 'CONNECTED' ? 'live-pulse bg-rose-600' : 'bg-white/10 text-white/50'}`}>
              ● LIVE
            </span>
            <span className="text-[20px] text-white/40">recorde: {hud.bestLength}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={toggleCalmEffects}
                className={`rounded-lg px-2 py-0.5 text-[18px] ${calmEffects ? 'bg-white/10 text-white/40' : 'bg-white/10 text-white/70 hover:bg-white/20'}`}
                title="Ativar/desativar flashes e tremores"
              >
                {calmEffects ? '⚡ off' : '⚡ on'}
              </button>
              <AudioControls audio={audio} />
            </div>
          </div>
        </header>

        <StatsBar hud={hud} />

        {/* Tabuleiro */}
        <div className="relative mt-8 self-center" style={{ width: BOARD_CSS, height: BOARD_CSS }}>
          <div className="board-frame absolute -inset-3 rounded-[36px]" />
          <canvas
            ref={canvasRef}
            className="relative block rounded-[26px]"
            style={{ width: BOARD_CSS, height: BOARD_CSS }}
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
        <div className={`${streamMode ? 'mt-10' : 'mt-6'} flex flex-1 flex-col gap-4 overflow-hidden`}>
          <ViewerHighlight item={highlight} />
          <EventFeed items={feed} rows={streamMode ? 6 : 1} />
          {!streamMode && (
            <ControlPanel
              liveMode={liveMode}
              mappings={live.mappings}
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
          className="absolute right-4 bottom-4 rounded-lg bg-white/5 px-3 py-1 text-[16px] text-white/20 hover:text-white/70"
          title="Sair do modo live (Esc)"
        >
          controles
        </button>
      )}
    </Stage>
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
