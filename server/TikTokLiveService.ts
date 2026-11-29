import {
  describeNormalized,
  normalizeUsername,
  type ConnectionState,
  type ConnectionStatus,
  type GiftCatalogEntry,
  type HistoryEntry,
  type NormalizedLiveEvent,
  type ProviderId,
} from '../src/integration/liveProtocol';
import { StreamOfflineError, type LiveProvider } from './providers/LiveProvider';

export interface ServiceOptions {
  /** Primeira espera de reconexão (dobra a cada tentativa). */
  baseDelayMs: number;
  maxDelayMs: number;
  /** Tentativas de reconexão antes de desistir (estado ERRO). */
  maxAttempts: number;
  /** Intervalo de verificação enquanto o perfil não está ao vivo. */
  offlinePollMs: number;
  /** Quantas verificações de "aguardando transmissão" antes de parar. */
  offlineMaxPolls: number;
  /** Silêncio máximo (sem nenhum evento) antes de considerar a conexão morta. */
  healthTimeoutMs: number;
  healthCheckMs: number;
  /** Sem eventos confirmados por este tempo, a transmissão volta a "sem dados". */
  streamIdleMs: number;
}

export const DEFAULT_SERVICE_OPTIONS: ServiceOptions = {
  baseDelayMs: 2000,
  maxDelayMs: 60_000,
  maxAttempts: 8,
  offlinePollMs: 30_000,
  offlineMaxPolls: 120,
  healthTimeoutMs: 180_000,
  healthCheckMs: 15_000,
  streamIdleMs: 180_000,
};

type Log = Omit<HistoryEntry, 'id'>;

/**
 * TikTokLiveService — mantém UMA conexão com a LIVE de um perfil.
 *
 * - Estados: DISCONNECTED → CONNECTING → CONNECTED; perfil fora do ar →
 *   WAITING_STREAM (verifica periodicamente); queda → RECONNECTING com espera
 *   progressiva e limite de tentativas → ERROR; fim da live → STREAM_ENDED.
 * - "Geração": cada connect/disconnect invalida tentativas pendentes, então
 *   nunca existem duas conexões/timers ativos ao mesmo tempo.
 * - Idempotência no servidor: o mesmo eventId não é repassado duas vezes.
 * - Falhas aqui nunca afetam o jogo: ele só deixa de receber eventos.
 */
export class TikTokLiveService {
  readonly opts: ServiceOptions;
  private status: ConnectionStatus;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private health: ReturnType<typeof setInterval> | null = null;
  private attempts = 0;
  private offlinePolls = 0;
  private seen = new Map<string, number>();
  private statusListeners = new Set<(s: ConnectionStatus) => void>();
  private eventListeners = new Set<(e: NormalizedLiveEvent) => void>();
  private logListeners = new Set<(l: Log) => void>();
  /** Diagnóstico/testes. */
  readonly counters = { forwarded: 0, duplicates: 0, connects: 0 };

  constructor(
    private provider: LiveProvider,
    options: Partial<ServiceOptions> = {},
    providerId: ProviderId = 'none',
    providerUrl?: string,
  ) {
    this.opts = { ...DEFAULT_SERVICE_OPTIONS, ...options };
    this.status = {
      state: 'DISCONNECTED',
      provider: provider.name,
      providerId,
      providerUrl,
      providerAvailable: false,
      needsUsername: provider.needsUsername !== false,
      streamState: 'UNKNOWN',
    };
    void this.refreshAvailability();
  }

  /** Troca o provedor ativo (desconecta o anterior antes). */
  async setProvider(provider: LiveProvider, providerId: ProviderId, providerUrl?: string): Promise<ConnectionStatus> {
    await this.disconnect('troca de provedor');
    this.provider = provider;
    this.set({
      provider: provider.name,
      providerId,
      providerUrl,
      needsUsername: provider.needsUsername !== false,
      username: undefined,
      roomId: undefined,
      viewerCount: undefined,
      streamState: 'UNKNOWN',
      lastVerifiedEventAt: undefined,
      lastEventSummary: undefined,
    });
    await this.refreshAvailability();
    this.log('provedor', `Provedor selecionado: ${provider.name}.`);
    return this.getStatus();
  }

  // ---------------------------------------------------------------- ouvintes
  onStatus(fn: (s: ConnectionStatus) => void) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }
  onEvent(fn: (e: NormalizedLiveEvent) => void) {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }
  onLog(fn: (l: Log) => void) {
    this.logListeners.add(fn);
    return () => this.logListeners.delete(fn);
  }

  getStatus(): ConnectionStatus {
    const s = { ...this.status };
    // Transmissão: "recebendo" só enquanto chegam eventos com origem confirmada.
    if (s.streamState === 'RECEIVING' && Date.now() - (s.lastVerifiedEventAt ?? 0) > this.opts.streamIdleMs) {
      s.streamState = 'UNKNOWN';
    }
    return s;
  }

  private set(patch: Partial<ConnectionStatus>) {
    this.status = { ...this.status, ...patch };
    const snap = this.getStatus();
    for (const fn of this.statusListeners) fn(snap);
  }

  private log(kind: string, summary: string, status: Log['status'] = 'info') {
    const entry: Log = { at: Date.now(), origin: 'SYSTEM', kind, summary, status };
    for (const fn of this.logListeners) fn(entry);
  }

  private setState(state: ConnectionState, patch: Partial<ConnectionStatus> = {}) {
    this.set({ ...patch, state });
  }

  async refreshAvailability() {
    const a = await this.provider.availability().catch(() => ({ ok: false, note: 'Falha ao verificar o provedor.' }));
    this.set({ providerAvailable: a.ok, providerNote: a.note });
    return a;
  }

  // ---------------------------------------------------------------- controle

  /** Conecta à LIVE de `@username`. Chamadas repetidas não duplicam conexões. */
  async connect(rawUsername: string): Promise<ConnectionStatus> {
    // TikFinity: usa a conta já conectada no app — não precisa de @username.
    const needsUser = this.provider.needsUsername !== false;
    const username = needsUser ? normalizeUsername(rawUsername) : normalizeUsername(rawUsername) ?? 'tikfinity';
    if (!username) {
      this.setState('ERROR', { error: 'Usuário inválido. Use o @username do perfil.' });
      return this.getStatus();
    }
    const busy: ConnectionState[] = ['CONNECTING', 'CONNECTED', 'RECONNECTING', 'WAITING_STREAM'];
    if (this.status.username === username && busy.includes(this.status.state)) return this.getStatus();
    if (busy.includes(this.status.state)) await this.disconnect('troca de perfil');
    const avail = await this.refreshAvailability();
    if (!avail.ok) {
      // Sem provedor utilizável: não adianta tentar de novo.
      this.generation++;
      this.setState('ERROR', { username, error: avail.note ?? 'Provedor indisponível.' });
      return this.getStatus();
    }
    const gen = ++this.generation;
    this.attempts = 0;
    this.offlinePolls = 0;
    this.set({
      username,
      roomId: undefined,
      connectedAt: undefined,
      error: undefined,
      viewerCount: undefined,
      streamState: 'UNKNOWN',
      lastVerifiedEventAt: undefined,
    });
    await this.attempt(gen, 'CONNECTING');
    return this.getStatus();
  }

  async disconnect(reason = 'manual'): Promise<void> {
    this.generation++;
    this.clearTimers();
    await this.provider.disconnect().catch(() => undefined);
    this.setState('DISCONNECTED', { error: undefined, nextRetryInMs: undefined, attempt: undefined });
    this.log('desconexão', `Desconectado (${reason}).`);
  }

  /** Verifica provedor e usuário sem abrir conexão. */
  async test(rawUsername?: string): Promise<{ ok: boolean; message: string }> {
    const a = await this.refreshAvailability();
    if (!a.ok) return { ok: false, message: a.note ?? 'Provedor indisponível.' };
    if (rawUsername !== undefined && !normalizeUsername(rawUsername)) {
      return { ok: false, message: 'Usuário inválido.' };
    }
    return { ok: true, message: a.note ?? 'Provedor disponível.' };
  }

  async fetchGifts(): Promise<GiftCatalogEntry[]> {
    if (this.status.state !== 'CONNECTED') throw new Error('Conecte-se a uma LIVE para carregar o catálogo.');
    return this.provider.fetchGifts();
  }

  private clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    if (this.health) clearInterval(this.health);
    this.timer = null;
    this.health = null;
  }

  private schedule(gen: number, ms: number, state: ConnectionState) {
    if (this.timer) clearTimeout(this.timer);
    this.setState(state, { nextRetryInMs: ms, attempt: this.attempts });
    this.timer = setTimeout(() => {
      this.timer = null;
      if (gen === this.generation) void this.attempt(gen, state === 'WAITING_STREAM' ? 'WAITING_STREAM' : 'RECONNECTING');
    }, ms);
  }

  private backoff(): number {
    return Math.min(this.opts.maxDelayMs, this.opts.baseDelayMs * 2 ** Math.max(0, this.attempts - 1));
  }

  private async attempt(gen: number, state: ConnectionState) {
    if (gen !== this.generation) return;
    const username = this.status.username!;
    this.setState(state === 'WAITING_STREAM' ? 'WAITING_STREAM' : state);
    this.counters.connects++;
    try {
      await this.provider.disconnect().catch(() => undefined); // nunca duas conexões
      const info = await this.provider.connect(username, {
        onEvent: (e) => this.handleEvent(gen, e),
        onDisconnected: (reason) => this.handleDrop(gen, reason),
        onStreamEnd: () => this.handleStreamEnd(gen),
        onError: (err) => this.log('erro', err.message, 'error'),
      });
      if (gen !== this.generation) {
        await this.provider.disconnect().catch(() => undefined);
        return;
      }
      this.attempts = 0;
      this.offlinePolls = 0;
      const now = Date.now();
      this.setState('CONNECTED', {
        roomId: info.roomId,
        viewerCount: info.viewerCount,
        connectedAt: now,
        lastEventAt: now,
        error: undefined,
        nextRetryInMs: undefined,
        attempt: undefined,
      });
      this.log(
        'conexão',
        this.provider.needsUsername === false
          ? `Conectado ao ${this.provider.name}.`
          : `Conectado à LIVE de @${username}${info.roomId ? ` (sala ${info.roomId})` : ''}.`,
        'ok',
      );
      this.startHealth(gen);
    } catch (err) {
      if (gen !== this.generation) return;
      if (err instanceof StreamOfflineError) {
        this.offlinePolls++;
        if (this.offlinePolls > this.opts.offlineMaxPolls) {
          this.setState('ERROR', { error: 'O perfil não iniciou a transmissão a tempo.' });
          return;
        }
        this.log('aguardando', `@${username} não está ao vivo; verificando de novo em ${Math.round(this.opts.offlinePollMs / 1000)} s.`);
        this.schedule(gen, this.opts.offlinePollMs, 'WAITING_STREAM');
        return;
      }
      this.retry(gen, (err as Error).message);
    }
  }

  private retry(gen: number, reason: string) {
    this.attempts++;
    if (this.attempts > this.opts.maxAttempts) {
      this.clearTimers();
      this.setState('ERROR', { error: `Falha após ${this.opts.maxAttempts} tentativas: ${reason}` });
      this.log('erro', `Reconexão abandonada: ${reason}`, 'error');
      return;
    }
    const ms = this.backoff();
    this.set({ error: reason });
    this.log('reconexão', `Tentativa ${this.attempts}/${this.opts.maxAttempts} em ${Math.round(ms / 1000)} s (${reason}).`);
    this.schedule(gen, ms, 'RECONNECTING');
  }

  private startHealth(gen: number) {
    if (this.health) clearInterval(this.health);
    if (this.provider.silenceIsNormal) return; // silêncio é normal (ex.: TikFinity sem LIVE)
    this.health = setInterval(() => {
      if (gen !== this.generation || this.status.state !== 'CONNECTED') return;
      const idle = Date.now() - (this.status.lastEventAt ?? 0);
      if (idle > this.opts.healthTimeoutMs) {
        if (this.health) clearInterval(this.health);
        this.health = null;
        this.log('saúde', `Sem eventos há ${Math.round(idle / 1000)} s; reconectando.`, 'error');
        void this.provider.disconnect().catch(() => undefined);
        this.retry(gen, 'conexão silenciosa');
      }
    }, this.opts.healthCheckMs);
  }

  private handleEvent(gen: number, e: NormalizedLiveEvent) {
    if (gen !== this.generation) return;
    const now = Date.now();
    if (this.seen.has(e.eventId)) {
      this.counters.duplicates++;
      return;
    }
    this.seen.set(e.eventId, now);
    if (this.seen.size > 5000) {
      for (const [id, t] of this.seen) if (now - t > 10 * 60_000) this.seen.delete(id);
    }
    const patch: Partial<ConnectionStatus> = {
      lastEventAt: now,
      lastEventSummary: `${describeNormalized(e)}${e.unverified ? ' (origem não confirmada)' : ''}`,
    };
    if (e.type === 'viewers') patch.viewerCount = e.viewerCount;
    if (!e.unverified && e.origin === 'REAL') {
      patch.lastVerifiedEventAt = now;
      patch.streamState = 'RECEIVING';
    }
    this.set(patch);
    this.counters.forwarded++;
    for (const fn of this.eventListeners) fn(e);
    if (e.type === 'streamEnd') this.handleStreamEnd(gen);
  }

  private handleDrop(gen: number, reason: string) {
    if (gen !== this.generation || this.status.state === 'STREAM_ENDED') return;
    if (this.health) clearInterval(this.health);
    this.health = null;
    this.log('queda', `Conexão perdida: ${reason}.`, 'error');
    this.retry(gen, reason);
  }

  private handleStreamEnd(gen: number) {
    if (gen !== this.generation || this.status.state === 'STREAM_ENDED') return;
    this.generation++; // não reconecta automaticamente após o fim da live
    this.clearTimers();
    void this.provider.disconnect().catch(() => undefined);
    this.setState('STREAM_ENDED', { nextRetryInMs: undefined, streamState: 'ENDED' });
    this.log('fim', 'A transmissão foi encerrada.', 'info');
  }
}
