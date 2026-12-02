import { useEffect, useState } from 'react';
import { adminApi, getAdminToken, setAdminToken } from '../integration/adminApi';
import { avatarDataUrl } from '../integration/avatar';
import type { LiveController } from '../integration/LiveController';
import {
  CONNECTION_LABEL,
  MANUAL_ITEMS_MAX,
  STREAM_LABEL,
  type LiveMode,
  type ProviderId,
  type ProviderOption,
} from '../integration/liveProtocol';
import type { SupporterTracker } from '../integration/supporters';

interface Props {
  live: LiveController;
  tracker: SupporterTracker;
  mode: LiveMode;
  setMode: (m: LiveMode) => void;
  onClose: () => void;
}

type Tab = 'tiktok' | 'items' | 'events' | 'ranking';

/**
 * Painel administrativo (oculto no modo de transmissão). Nenhuma senha do
 * TikTok é pedida: apenas o @username público e o token do backend local.
 */
export function AdminDrawer({ live, tracker, mode, setMode, onClose }: Props) {
  const [tab, setTab] = useState<Tab>('tiktok');
  const [token, setToken] = useState(getAdminToken());
  return (
    <div className="absolute inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div
        className="flex h-full w-[900px] flex-col gap-5 overflow-hidden border-l border-white/10 bg-[#0b1019] p-8 text-[22px] text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[40px] font-black">Configurações</h2>
          <button onClick={onClose} className="rounded-xl bg-white/10 px-4 py-2 hover:bg-white/20">
            Fechar ✕
          </button>
        </div>

        <ProviderSelector live={live} mode={mode} setMode={setMode} token={token} />

        <label className="flex items-center gap-3">
          <span className="w-56 text-white/60">Token do servidor</span>
          <input
            type="password"
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setAdminToken(e.target.value);
            }}
            placeholder="ADMIN_TOKEN do backend"
            className="flex-1 rounded-xl bg-white/10 px-4 py-2 outline-none"
            autoComplete="off"
          />
        </label>

        <div className="flex gap-2">
          {([
            ['tiktok', 'TikTok LIVE'],
            ['items', 'Itens'],
            ['events', 'Eventos'],
            ['ranking', 'Ranking da sessão'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-xl px-4 py-2 ${tab === id ? 'bg-white/20 font-bold' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto pr-2">
          {tab === 'tiktok' && <TikTokPanel live={live} />}
          {tab === 'items' && <ManualItemsPanel />}
          {tab === 'events' && <EventsPanel live={live} />}
          {tab === 'ranking' && <SessionRanking tracker={tracker} />}
        </div>
      </div>
    </div>
  );
}

const STATIC_PROVIDERS: ProviderOption[] = [
  { id: 'none', label: 'Simulação', available: true },
  { id: 'tikfinity', label: 'TikFinity', available: true },
  { id: 'connector', label: 'TikTok Live Connector', available: false, note: 'Dependência não instalada.' },
  { id: 'official', label: 'API oficial', available: false, note: 'Reservado para implementação futura.' },
];

/** Seletor de provedor: Simulação · TikFinity · Connector · API oficial. */
function ProviderSelector({
  live,
  mode,
  setMode,
  token,
}: {
  live: LiveController;
  mode: LiveMode;
  setMode: (m: LiveMode) => void;
  token: string;
}) {
  const [options, setOptions] = useState<ProviderOption[]>(STATIC_PROVIDERS);
  const [url, setUrl] = useState(live.status?.providerUrl ?? 'ws://localhost:21213/');
  const [msg, setMsg] = useState<string | null>(null);
  const current: ProviderId = mode === 'SIMULATION' ? 'none' : (live.status?.providerId ?? 'none');
  useEffect(() => {
    if (!token) return;
    adminApi
      .providers()
      .then((r) => setOptions(r.providers))
      .catch(() => undefined);
  }, [token]);
  const choose = async (id: ProviderId, withUrl?: string) => {
    setMsg(null);
    try {
      await adminApi.setProvider(id, id === 'tikfinity' ? withUrl : undefined);
      setMode(id === 'none' ? 'SIMULATION' : 'TIKTOK_LIVE');
    } catch (e) {
      if (id === 'none') setMode('SIMULATION'); // simulação funciona sem servidor
      setMsg((e as Error).message);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-2xl bg-white/[0.04] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 text-white/60">Provedor:</span>
        {options.map((o) => (
          <button
            key={o.id}
            disabled={!o.available}
            title={o.note}
            onClick={() => choose(o.id, url)}
            className={`rounded-xl px-4 py-2 font-bold ${
              current === o.id ? 'bg-amber-400 text-black' : o.available ? 'bg-white/10 hover:bg-white/20' : 'cursor-not-allowed bg-white/5 text-white/30'
            }`}
          >
            {o.label}
            {!o.available && ' (indisponível)'}
          </button>
        ))}
      </div>
      {current === 'tikfinity' && (
        <label className="flex items-center gap-3 text-[20px]">
          <span className="w-56 text-white/60">WebSocket do TikFinity</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} className="flex-1 rounded-xl bg-white/10 px-3 py-1 outline-none" />
          <button className="rounded-xl bg-white/10 px-3 py-1 hover:bg-white/20" onClick={() => choose('tikfinity', url)}>
            Aplicar
          </button>
        </label>
      )}
      <span className="text-[16px] text-white/40">
        Modo atual: {mode === 'SIMULATION' ? 'SIMULAÇÃO (eventos fictícios identificados)' : 'TIKTOK LIVE (somente eventos reais)'}
      </span>
      {msg && <span className="text-[18px] text-rose-200">{msg}</span>}
    </div>
  );
}

function fmtTime(t?: number) {
  return t ? new Date(t).toLocaleTimeString('pt-BR') : '—';
}

function TikTokPanel({ live }: { live: LiveController }) {
  const [username, setUsername] = useState(live.status?.username ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const s = live.status;
  const run = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try {
      const r = (await fn()) as { message?: string } | undefined;
      if (r && typeof r === 'object' && 'message' in r && r.message) setMsg(String(r.message));
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const rows: Array<[string, string]> = [
    ['Servidor local', live.socketState === 'open' ? 'conectado' : live.socketState === 'failed' ? 'indisponível' : live.socketState],
    ['Provedor', s ? `${s.provider} — ${s.providerAvailable ? 'disponível' : 'indisponível'}` : '—'],
    [s?.providerId === 'tikfinity' ? 'Conexão com o TikFinity' : 'Conexão', s ? CONNECTION_LABEL[s.state] : '—'],
    ['Transmissão TikTok', s?.streamState ? STREAM_LABEL[s.streamState] : '—'],
    ['Espectadores', s?.viewerCount !== undefined ? String(s.viewerCount) : '—'],
    ['Sala (room id)', s?.roomId ?? '—'],
    ['Conectado às', fmtTime(s?.connectedAt)],
    ['Último evento', s?.lastEventSummary ? `${s.lastEventSummary} (${fmtTime(s.lastEventAt)})` : '—'],
  ];
  if (s?.error) rows.push(['Erro', s.error]);
  if (s?.nextRetryInMs) rows.push(['Próxima tentativa', `${Math.round(s.nextRetryInMs / 1000)} s (tentativa ${s.attempt ?? 0})`]);
  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-[28px] font-black">TikTok LIVE</h3>
      {s?.providerNote && <p className="rounded-xl bg-amber-400/10 p-3 text-[18px] text-amber-100/80">{s.providerNote}</p>}
      {s?.needsUsername !== false ? (
        <label className="flex items-center gap-3">
          <span className="w-56 text-white/60">@username</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="@perfil"
            maxLength={25}
            className="flex-1 rounded-xl bg-white/10 px-4 py-2 outline-none"
          />
        </label>
      ) : (
        <p className="text-[18px] text-white/50">O TikFinity usa a conta conectada no próprio aplicativo — não é preciso informar @username.</p>
      )}
      <label className="flex items-center gap-2 text-[18px] text-white/70">
        <input
          type="checkbox"
          checked={live.unverifiedPolicy === 'simulate'}
          onChange={(e) => live.setUnverifiedPolicy(e.target.checked ? 'simulate' : 'ignore')}
        />
        Aplicar eventos de origem não confirmada (ex.: testes do TikFinity) como SIMULADOS
      </label>
      <div className="flex gap-3">
        <button className="rounded-xl bg-emerald-500/80 px-5 py-2 font-bold hover:bg-emerald-500" onClick={() => run(() => adminApi.connect(username))}>
          Conectar
        </button>
        <button className="rounded-xl bg-rose-500/70 px-5 py-2 font-bold hover:bg-rose-500" onClick={() => run(() => adminApi.disconnect())}>
          Desconectar
        </button>
        <button className="rounded-xl bg-white/10 px-5 py-2 hover:bg-white/20" onClick={() => run(() => adminApi.test(username || undefined))}>
          Testar conexão
        </button>
      </div>
      {msg && <p className="text-[18px] text-white/70">{msg}</p>}
      <table className="w-full text-[20px]">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-white/5">
              <td className="py-2 pr-4 text-white/50">{k}</td>
              <td className="py-2">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Botões de inserção manual (AJUSTE AQUI as quantidades). */
const MANUAL_APPLES = [3, 30, 90, 300];
const MANUAL_BOMBS = [30, 90];

/**
 * Inserção manual de maçãs/bombas pelo operador. Vai pelo servidor local para
 * todas as telas abertas do jogo (inclusive a fonte Navegador do OBS).
 */
function ManualItemsPanel() {
  const [msg, setMsg] = useState<string | null>(null);
  const [custom, setCustom] = useState(10);
  const add = async (item: 'apple' | 'bomb', count: number) => {
    try {
      const r = await adminApi.addItems({ item, count });
      setMsg(`+${count} ${item === 'apple' ? '🍎' : '💣'} enviado para ${r.screens} tela(s) do jogo.`);
    } catch (e) {
      setMsg(`Não enviado: ${(e as Error).message}. Confira o token e se o servidor (npm run server) está rodando.`);
    }
  };
  const btn = 'rounded-2xl px-4 py-3 text-[22px] font-bold transition active:scale-95';
  return (
    <div className="flex flex-col gap-4">
      <h3 className="text-[28px] font-black">Inserir itens manualmente</h3>
      <p className="text-[18px] text-white/50">
        Os itens entram em todas as telas do jogo conectadas ao servidor (esta e a fonte do OBS). Nada aparece na tela da LIVE além dos
        próprios itens no tabuleiro.
      </p>
      <div className="flex flex-wrap gap-3">
        {MANUAL_APPLES.map((n) => (
          <button key={`a${n}`} className={`${btn} border border-red-400/30 bg-red-500/15 text-red-200 hover:bg-red-500/30`} onClick={() => add('apple', n)}>
            +{n} 🍎
          </button>
        ))}
        {MANUAL_BOMBS.map((n) => (
          <button key={`b${n}`} className={`${btn} border border-orange-400/30 bg-orange-500/15 text-orange-200 hover:bg-orange-500/30`} onClick={() => add('bomb', n)}>
            +{n} 💣
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <span className="text-white/60">Outra quantidade</span>
        <input
          type="number"
          min={1}
          max={MANUAL_ITEMS_MAX}
          value={custom}
          onChange={(e) => setCustom(Math.max(1, Math.min(MANUAL_ITEMS_MAX, Math.round(Number(e.target.value) || 1))))}
          className="w-28 rounded-lg bg-white/10 px-2 py-1"
        />
        <button className="rounded-xl bg-white/10 px-4 py-2 hover:bg-white/20" onClick={() => add('apple', custom)}>
          🍎
        </button>
        <button className="rounded-xl bg-white/10 px-4 py-2 hover:bg-white/20" onClick={() => add('bomb', custom)}>
          💣
        </button>
      </div>
      {msg && <p className="text-[18px] text-white/70">{msg}</p>}
    </div>
  );
}

const STATUS_STYLE: Record<string, string> = {
  applied: 'text-emerald-300',
  ok: 'text-white/70',
  info: 'text-white/50',
  ignored: 'text-amber-200/70',
  duplicate: 'text-amber-300',
  error: 'text-rose-300',
};

function EventsPanel({ live }: { live: LiveController }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="mb-2 text-[28px] font-black">Histórico em tempo real</h3>
      {live.history.length === 0 && <p className="text-white/40">Nenhum evento ainda.</p>}
      {live.history.map((h) => (
        <div key={h.id} className="flex gap-3 border-b border-white/5 py-1 text-[18px]">
          <span className="w-24 shrink-0 tabular-nums text-white/40">{fmtTime(h.at)}</span>
          <span
            className={`w-28 shrink-0 rounded px-2 text-center font-bold ${
              h.origin === 'REAL' ? 'bg-emerald-500/20 text-emerald-200' : h.origin === 'SIMULATED' ? 'bg-sky-500/20 text-sky-200' : 'bg-white/10 text-white/60'
            }`}
          >
            {h.origin === 'SYSTEM' ? 'SISTEMA' : h.origin}
          </span>
          <span className="w-28 shrink-0 text-white/50">{h.kind}</span>
          <span className={`flex-1 ${STATUS_STYLE[h.status] ?? ''}`}>{h.summary}</span>
        </div>
      ))}
    </div>
  );
}

function SessionRanking({ tracker }: { tracker: SupporterTracker }) {
  const likes = tracker.topLikes(10, 'session');
  const List = ({ title, items, value }: { title: string; items: typeof likes; value: (e: (typeof likes)[number]) => string }) => (
    <div className="flex flex-1 flex-col gap-2">
      <h4 className="font-black tracking-widest text-white/60">{title}</h4>
      {items.length === 0 && <span className="text-white/30">Sem dados nesta sessão.</span>}
      {items.map((e, i) => (
        <div key={e.id} className="flex items-center gap-2">
          <span className="w-6 text-white/40">{i + 1}</span>
          <img src={e.avatarUrl ?? avatarDataUrl(e.name)} alt="" width={36} height={36} referrerPolicy="no-referrer" className="h-9 w-9 rounded-full" />
          <span className="flex-1 truncate">{e.name}</span>
          <span className="tabular-nums text-amber-200">{value(e)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[28px] font-black">
        Ranking da sessão <span className="text-[18px] text-white/40">({tracker.activeOrigin === 'REAL' ? 'TikTok LIVE' : 'simulação'})</span>
      </h3>
      <div className="flex gap-6">
        <List title="CURTIDAS" items={likes} value={(e) => `${e.likes} ❤`} />
      </div>
    </div>
  );
}
