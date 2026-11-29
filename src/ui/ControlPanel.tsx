import type { GameCommand } from '../engine/types';
import type { GiftMapping, LiveMode } from '../integration/liveProtocol';
import type { HudSnapshot } from './useGameEngine';

interface Props {
  hud: HudSnapshot;
  dispatch: (cmd: GameCommand) => void;
  liveOn: boolean;
  toggleLive: () => void;
  simulateOne: () => void;
  showPath: boolean;
  setShowPath: (v: boolean) => void;
  onStreamMode: () => void;
  liveMode: LiveMode;
  mappings: GiftMapping[];
  onAdmin: () => void;
}

/** Imagem real do presente configurado para esta ação/quantidade, se houver. */
function giftImage(mappings: GiftMapping[], action: GiftMapping['action'], quantity: number) {
  return mappings.find((m) => m.active && m.giftId && m.imageUrl && m.action === action && m.quantity === quantity)?.imageUrl;
}

function Icon({ src, fallback }: { src?: string; fallback: string }) {
  return src ? <img src={src} alt="" referrerPolicy="no-referrer" className="inline h-7 w-7 object-contain align-middle" /> : <>{fallback}</>;
}

const APPLE_BTNS = [3, 30, 90, 300];
const BOMB_BTNS = [30, 90];

export function ControlPanel(p: Props) {
  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-white/10 bg-white/[0.03] p-5">
      <div className="grid grid-cols-8 gap-3">
        {APPLE_BTNS.map((n) => (
          <Btn key={n} tone="apple" onClick={() => p.dispatch({ type: 'ADD_APPLES', count: n, source: 'teste' })}>
            +{n} <Icon src={giftImage(p.mappings, 'APPLE', n)} fallback="🍎" />
          </Btn>
        ))}
        {BOMB_BTNS.map((n) => (
          <Btn key={n} tone="bomb" onClick={() => p.dispatch({ type: 'ADD_BOMBS', count: n, source: 'teste' })}>
            +{n} <Icon src={giftImage(p.mappings, 'BOMB', n)} fallback="💣" />
          </Btn>
        ))}
        <Btn tone="gold" onClick={() => p.dispatch({ type: 'SPAWN_SPECIAL', kind: 'GOLDEN_APPLE' })}>
          ✨🍎
        </Btn>
        <Btn tone="bomb" onClick={() => p.dispatch({ type: 'SPAWN_SPECIAL', kind: 'SPECIAL_BOMB' })}>
          ✨💣
        </Btn>
      </div>

      <div className="grid grid-cols-7 gap-3">
        <Btn onClick={() => p.dispatch({ type: 'TOGGLE_PAUSE' })}>{p.hud.paused ? '▶ Retomar' : '⏸ Pausar'}</Btn>
        <Btn onClick={() => p.dispatch({ type: 'RESTART' })}>↻ Reiniciar</Btn>
        {p.liveMode === 'SIMULATION' ? (
          <>
            <Btn active={p.liveOn} onClick={p.toggleLive}>
              {p.liveOn ? '● Simulação ON' : '○ Simulação'}
            </Btn>
            <Btn onClick={p.simulateOne}>🎁 Evento</Btn>
          </>
        ) : (
          <>
            <Btn active onClick={p.onAdmin}>
              ● TikTok LIVE
            </Btn>
            <Btn onClick={p.onAdmin}>📡 Conexão</Btn>
          </>
        )}
        <Btn active={p.showPath} onClick={() => p.setShowPath(!p.showPath)}>
          Rota
        </Btn>
        <Btn onClick={p.onStreamMode}>Modo live</Btn>
        <Btn onClick={p.onAdmin}>⚙ Config.</Btn>
      </div>
    </div>
  );
}

function Btn({
  children,
  onClick,
  tone,
  active,
}: {
  children: React.ReactNode;
  onClick: () => void;
  tone?: 'apple' | 'bomb' | 'gold';
  active?: boolean;
}) {
  const base = 'whitespace-nowrap leading-tight rounded-2xl px-2 py-2.5 text-[20px] font-bold transition active:scale-95 select-none';
  const color =
    tone === 'apple'
      ? 'bg-red-500/15 text-red-200 hover:bg-red-500/30 border border-red-400/30'
      : tone === 'gold'
        ? 'bg-amber-400/15 text-amber-200 hover:bg-amber-400/30 border border-amber-300/40'
        : tone === 'bomb'
        ? 'bg-orange-500/15 text-orange-200 hover:bg-orange-500/30 border border-orange-400/30'
        : active
          ? 'bg-amber-400 text-black'
          : 'bg-white/10 text-white/80 hover:bg-white/20 border border-white/10';
  return (
    <button className={`${base} ${color}`} onClick={onClick}>
      {children}
    </button>
  );
}
