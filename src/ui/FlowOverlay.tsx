import type { RoundResults } from '../integration/roundResults';
import { ResultsPanel } from './ResultsPanel';
import type { HudSnapshot } from './useGameEngine';
import { reasonLabel } from './useGameEngine';

interface Props {
  hud: HudSnapshot;
  results: RoundResults | null;
  resultsTotalMs: number;
  onNext: () => void;
}

/**
 * Camada visual dos estados da partida, desenhada sobre o tabuleiro:
 * READY (GET READY), COUNTDOWN (3, 2, 1, GO!), VICTORY (escurecimento +
 * comemoração), DEFEAT e RESULTS (painel). PLAYING não mostra nada.
 */
export function FlowOverlay({ hud, results, resultsTotalMs, onNext }: Props) {
  switch (hud.flow) {
    case 'READY':
      return (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[26px] bg-black/25">
          <div className="get-ready title-gold text-[110px] font-black tracking-wider">GET READY</div>
        </div>
      );
    case 'COUNTDOWN': {
      const v = hud.countdown ?? 0;
      return (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[26px] bg-black/20">
          <div key={v} className={`count-pop font-black ${v > 0 ? 'text-[220px] text-white' : 'title-gold text-[200px]'}`}>
            {v > 0 ? v : 'GO!'}
          </div>
        </div>
      );
    }
    case 'VICTORY':
      return (
        <div className="dim-in pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-[26px] bg-black/45">
          <div className="count-pop title-gold text-[120px] font-black">VITÓRIA!</div>
          <div className="mt-2 text-[34px] text-white/85">Tabuleiro completo · {hud.length} de tamanho</div>
        </div>
      );
    case 'DEFEAT':
      return (
        <div className="dim-in pointer-events-none absolute inset-0 flex flex-col items-center justify-center rounded-[26px] bg-black/55">
          <div className="text-[110px] font-black text-rose-400">FIM DE JOGO</div>
          <div className="mt-2 text-[34px] text-white/80">
            {reasonLabel(hud.endReason)} · {hud.length} de tamanho
          </div>
        </div>
      );
    case 'RESULTS':
      return results ? (
        <ResultsPanel results={results} remainingMs={hud.flowRemainingMs} totalMs={resultsTotalMs} onNext={onNext} />
      ) : null;
    case 'RESTARTING':
      return <div className="dim-out pointer-events-none absolute inset-0 rounded-[26px] bg-black/40" />;
    default:
      return null;
  }
}
