/**
 * Protocolo compartilhado entre o backend (TikTokLiveService) e o jogo.
 * Tudo que chega de fora passa por `validateEvent` / `sanitizeText`.
 * Nenhum conteúdo de espectador é executado — só exibido como texto.
 */

/** Origem de um acontecimento: transmissão real ou simulação de teste. */
export type LiveOrigin = 'REAL' | 'SIMULATED';

/** Modo de funcionamento escolhido no painel administrativo. */
export type LiveMode = 'SIMULATION' | 'TIKTOK_LIVE';

export type ConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'WAITING_STREAM'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'STREAM_ENDED'
  | 'ERROR';

export const CONNECTION_LABEL: Record<ConnectionState, string> = {
  DISCONNECTED: 'Desconectado',
  CONNECTING: 'Conectando',
  WAITING_STREAM: 'Aguardando transmissão',
  CONNECTED: 'Conectado',
  RECONNECTING: 'Reconectando',
  STREAM_ENDED: 'Transmissão encerrada',
  ERROR: 'Erro',
};

/** Dados mínimos do espectador (minimização de dados pessoais). */
export interface LiveUser {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
}

interface Base {
  /** Identificador único do evento (idempotência). */
  eventId: string;
  origin: LiveOrigin;
  /**
   * Origem NÃO confirmada (ex.: evento de teste do TikFinity sem os marcadores
   * de um evento de transmissão). Nunca é tratado como REAL.
   */
  unverified?: boolean;
  /** Momento do acontecimento (ms epoch), conforme o provedor. */
  at: number;
  roomId?: string;
}

export type NormalizedLiveEvent =
  | (Base & {
      type: 'gift';
      user: LiveUser;
      giftId: string;
      giftName: string;
      /** Quantidade ACUMULADA no combo (streak) ou enviada de uma vez. */
      repeatCount: number;
      /** true quando o combo terminou (ou presente sem combo). */
      repeatEnd: boolean;
      /** Presente que gera combos (atualizações sucessivas de repeatCount). */
      streakable: boolean;
      /** Identificador do combo, se o provedor informar. */
      groupId?: string;
      /** Valor unitário informado pelo provedor (ex.: diamantes/moedas). */
      unitValue?: number;
      giftImageUrl?: string;
    })
  | (Base & { type: 'like'; user: LiveUser; count: number; totalLikes?: number })
  | (Base & { type: 'chat'; user: LiveUser; comment: string })
  | (Base & { type: 'member'; user: LiveUser })
  | (Base & { type: 'follow'; user: LiveUser })
  | (Base & { type: 'share'; user: LiveUser })
  | (Base & { type: 'subscribe'; user: LiveUser })
  | (Base & { type: 'viewers'; viewerCount: number })
  | (Base & { type: 'streamEnd' });

/** Provedores selecionáveis no painel. */
export type ProviderId = 'none' | 'tikfinity' | 'connector' | 'official';

export interface ProviderOption {
  id: ProviderId;
  label: string;
  available: boolean;
  note?: string;
}

/** Estado da transmissão TikTok, quando o provedor permite saber. */
export type StreamState = 'UNKNOWN' | 'RECEIVING' | 'ENDED';

export const STREAM_LABEL: Record<StreamState, string> = {
  UNKNOWN: 'Sem dados da transmissão ainda',
  RECEIVING: 'Recebendo eventos da transmissão',
  ENDED: 'Transmissão encerrada',
};

export interface ConnectionStatus {
  state: ConnectionState;
  /** Provedor ativo (id). */
  providerId?: ProviderId;
  /** Endereço do TikFinity (quando for o provedor ativo). */
  providerUrl?: string;
  /** Estado da transmissão TikTok (separado da conexão com o provedor). */
  streamState?: StreamState;
  /** Último evento com origem confirmada (base do estado da transmissão). */
  lastVerifiedEventAt?: number;
  /** O provedor exige @username? (TikFinity não: usa a conta do app). */
  needsUsername?: boolean;
  username?: string;
  roomId?: string;
  connectedAt?: number;
  viewerCount?: number;
  lastEventAt?: number;
  lastEventSummary?: string;
  error?: string;
  attempt?: number;
  nextRetryInMs?: number;
  provider: string;
  providerAvailable: boolean;
  providerNote?: string;
}

/**
 * Interações GRATUITAS do chat (iguais para todos os espectadores).
 * Presentes pagos não geram nenhum efeito no jogo — não há configuração que
 * os vincule a recompensas.
 */
export interface InteractionSettings {
  /** Comandos do chat (!maçã / !bomba) ativos. */
  commandsEnabled: boolean;
  /** Maçãs adicionadas por comando !maçã. */
  applesPerCommand: number;
  /** Bombas adicionadas por comando !bomba. */
  bombsPerCommand: number;
  /** Intervalo mínimo entre comandos do MESMO espectador (ms). */
  userCooldownMs: number;
  /** Limite de comandos simultâneos: no máximo N comandos (de todos) por janela. */
  maxCommandsPerWindow: number;
  /** Duração da janela do limite acima (ms). */
  windowMs: number;
}

/** Valores iniciais (fonte única: jogo e servidor). */
export const DEFAULT_INTERACTIONS: InteractionSettings = {
  commandsEnabled: true,
  applesPerCommand: 3,
  bombsPerCommand: 3,
  userCooldownMs: 30_000,
  maxCommandsPerWindow: 5,
  windowMs: 10_000,
};

/** Limites aceitos pelo painel (validação de tudo que chega de fora). */
export const INTERACTION_LIMITS = {
  applesPerCommand: [1, 20],
  bombsPerCommand: [1, 20],
  userCooldownMs: [5_000, 600_000],
  maxCommandsPerWindow: [1, 50],
  windowMs: [1_000, 120_000],
} as const;

/**
 * Itens inseridos manualmente pelo operador (painel ⚙ Config. → Itens). O
 * servidor repassa a todas as telas do jogo (inclusive a fonte do OBS).
 */
export interface ManualItems {
  item: 'apple' | 'bomb';
  count: number;
}

/** Limite por clique (AJUSTE AQUI se precisar de mais). */
export const MANUAL_ITEMS_MAX = 500;

/** Valida um pedido de itens manuais. null = inválido. */
export function validateManualItems(raw: unknown): ManualItems | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.item !== 'apple' && o.item !== 'bomb') return null;
  const n = o.count;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MANUAL_ITEMS_MAX) return null;
  return { item: o.item, count: n };
}

/** Valida configurações recebidas (painel/servidor). null = inválidas. */
export function validateInteractionSettings(raw: unknown): InteractionSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.commandsEnabled !== 'boolean') return null;
  const out: Record<string, unknown> = { commandsEnabled: o.commandsEnabled };
  for (const [k, [min, max]] of Object.entries(INTERACTION_LIMITS)) {
    const v = num(o[k], min, max);
    if (v === null) return null;
    out[k] = Math.round(v);
  }
  return out as unknown as InteractionSettings;
}

/** Registro do histórico de interações. */
export interface HistoryEntry {
  id: number;
  at: number;
  origin: LiveOrigin | 'SYSTEM';
  kind: string;
  summary: string;
  status: 'ok' | 'applied' | 'ignored' | 'duplicate' | 'error' | 'info';
}

/** Mensagens servidor → jogo (WebSocket). */
export type ServerMessage =
  | { kind: 'status'; status: ConnectionStatus }
  | { kind: 'event'; event: NormalizedLiveEvent }
  | { kind: 'settings'; settings: InteractionSettings }
  | { kind: 'log'; entry: Omit<HistoryEntry, 'id'> }
  | { kind: 'pong'; at: number }
  | { kind: 'items'; items: ManualItems };

// ------------------------------------------------------------ validação

const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

/** Remove caracteres de controle/direcionais, colapsa espaços e limita o tamanho. */
export function sanitizeText(v: unknown, max = 60): string {
  if (typeof v !== 'string') return '';
  return v.replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Aceita apenas URLs https (imagens); qualquer outra coisa é descartada. */
export function sanitizeUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 2048) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** @username do TikTok (2–24 caracteres: letras, números, ponto e sublinhado). */
export function normalizeUsername(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const u = v.trim().replace(/^@/, '');
  return /^[A-Za-z0-9._]{2,24}$/.test(u) ? u : null;
}

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function user(v: unknown): LiveUser | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const userId = sanitizeText(String(o.userId ?? ''), 40);
  const username = sanitizeText(o.username, 32);
  if (!userId || !username) return null;
  return {
    userId,
    username,
    displayName: sanitizeText(o.displayName, 40) || username,
    avatarUrl: sanitizeUrl(o.avatarUrl),
  };
}

/**
 * Valida e normaliza um evento vindo de fora (WebSocket). Retorna null se
 * inválido. Nada é confiável por padrão: tipos, limites e textos são checados.
 */
export function validateEvent(raw: unknown): NormalizedLiveEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const eventId = sanitizeText(o.eventId, 120);
  const origin: LiveOrigin | null = o.origin === 'REAL' || o.origin === 'SIMULATED' ? o.origin : null;
  const at = num(o.at, 0, 8.64e15);
  if (!eventId || !origin || at === null) return null;
  const base = {
    eventId,
    origin,
    at,
    roomId: o.roomId ? sanitizeText(String(o.roomId), 40) : undefined,
    ...(o.unverified === true ? { unverified: true } : {}),
  };
  switch (o.type) {
    case 'gift': {
      const u = user(o.user);
      const giftId = sanitizeText(String(o.giftId ?? ''), 40);
      const repeatCount = num(o.repeatCount, 1, 100_000);
      if (!u || !giftId || repeatCount === null) return null;
      return {
        ...base,
        type: 'gift',
        user: u,
        giftId,
        giftName: sanitizeText(o.giftName, 40) || giftId,
        repeatCount: Math.floor(repeatCount),
        repeatEnd: o.repeatEnd === true,
        streakable: o.streakable === true,
        groupId: o.groupId ? sanitizeText(String(o.groupId), 40) : undefined,
        unitValue: num(o.unitValue, 0, 1_000_000) ?? undefined,
        giftImageUrl: sanitizeUrl(o.giftImageUrl),
      };
    }
    case 'like': {
      const u = user(o.user);
      const count = num(o.count, 1, 100_000);
      if (!u || count === null) return null;
      return { ...base, type: 'like', user: u, count: Math.floor(count), totalLikes: num(o.totalLikes, 0, 1e12) ?? undefined };
    }
    case 'chat': {
      const u = user(o.user);
      if (!u) return null;
      return { ...base, type: 'chat', user: u, comment: sanitizeText(o.comment, 200) };
    }
    case 'member':
    case 'follow':
    case 'share':
    case 'subscribe': {
      const u = user(o.user);
      if (!u) return null;
      return { ...base, type: o.type, user: u };
    }
    case 'viewers': {
      const v = num(o.viewerCount, 0, 1e9);
      return v === null ? null : { ...base, type: 'viewers', viewerCount: Math.floor(v) };
    }
    case 'streamEnd':
      return { ...base, type: 'streamEnd' };
    default:
      return null;
  }
}

/** Resumo curto de um evento (histórico / último evento). */
export function describeNormalized(e: NormalizedLiveEvent): string {
  switch (e.type) {
    case 'gift':
      return `${e.user.displayName} enviou ${e.giftName} x${e.repeatCount}${e.streakable && !e.repeatEnd ? ' (combo)' : ''}`;
    case 'like':
      return `${e.user.displayName} curtiu ${e.count}x`;
    case 'chat':
      return `${e.user.displayName}: ${e.comment}`;
    case 'member':
      return `${e.user.displayName} entrou`;
    case 'follow':
      return `${e.user.displayName} começou a seguir`;
    case 'share':
      return `${e.user.displayName} compartilhou`;
    case 'subscribe':
      return `${e.user.displayName} assinou`;
    case 'viewers':
      return `${e.viewerCount} espectadores`;
    case 'streamEnd':
      return 'transmissão encerrada';
  }
}
