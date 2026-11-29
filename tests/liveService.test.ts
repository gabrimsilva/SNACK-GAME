import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionState, NormalizedLiveEvent } from '../src/integration/liveProtocol';
import { MockProvider } from '../server/providers/MockProvider';
import { NoProvider } from '../server/providers/NoProvider';
import { TikTokLiveService } from '../server/TikTokLiveService';

const OPTS = { baseDelayMs: 1000, maxDelayMs: 8000, maxAttempts: 3, offlinePollMs: 5000, offlineMaxPolls: 3, healthTimeoutMs: 60_000, healthCheckMs: 5000 };

function setup() {
  const provider = new MockProvider();
  const service = new TikTokLiveService(provider, OPTS);
  const states: ConnectionState[] = [];
  service.onStatus((s) => {
    if (states[states.length - 1] !== s.state) states.push(s.state);
  });
  const events: NormalizedLiveEvent[] = [];
  service.onEvent((e) => events.push(e));
  return { provider, service, states, events };
}

const viewers = (id: string, n = 10): NormalizedLiveEvent => ({ type: 'viewers', eventId: id, origin: 'REAL', at: Date.now(), viewerCount: n });

describe('TikTokLiveService — conexão', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('conecta, informa sala/espectadores/horário e desconecta', async () => {
    const { service, provider, states } = setup();
    const s = await service.connect('@maria.live');
    expect(s).toMatchObject({ state: 'CONNECTED', username: 'maria.live', roomId: 'room-123', viewerCount: 42 });
    expect(s.connectedAt).toBeGreaterThan(0);
    await service.disconnect();
    expect(service.getStatus().state).toBe('DISCONNECTED');
    expect(provider.connected).toBe(false);
    // (o status inicial "DISCONNECTED" é emitido ao verificar o provedor)
    expect(states.slice(states.indexOf('CONNECTING'))).toEqual(['CONNECTING', 'CONNECTED', 'DISCONNECTED']);
  });

  it('usuário inválido é recusado sem tentar conectar', async () => {
    const { service, provider } = setup();
    const s = await service.connect('nome com espaço!');
    expect(s.state).toBe('ERROR');
    expect(provider.connectCalls).toBe(0);
  });

  it('sem provedor configurado: erro imediato, sem tentativas inúteis', async () => {
    const service = new TikTokLiveService(new NoProvider(), OPTS);
    const s = await service.connect('maria');
    expect(s.state).toBe('ERROR');
    expect(s.error).toMatch(/provedor/i);
  });

  it('perfil que não está transmitindo: aguarda e conecta quando a LIVE começa', async () => {
    const { service, provider, states } = setup();
    provider.live = false;
    await service.connect('maria');
    expect(service.getStatus().state).toBe('WAITING_STREAM');
    provider.live = true;
    await vi.advanceTimersByTimeAsync(OPTS.offlinePollMs);
    expect(service.getStatus().state).toBe('CONNECTED');
    expect(states).toContain('WAITING_STREAM');
  });

  it('perfil fora do ar por muito tempo: desiste com erro (limite de verificações)', async () => {
    const { service, provider } = setup();
    provider.live = false;
    await service.connect('maria');
    await vi.advanceTimersByTimeAsync(OPTS.offlinePollMs * (OPTS.offlineMaxPolls + 1));
    expect(service.getStatus().state).toBe('ERROR');
  });

  it('chamadas repetidas de conectar não duplicam conexões', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    await service.connect('maria');
    await service.connect('@maria');
    expect(provider.connectCalls).toBe(1);
  });
});

describe('TikTokLiveService — estabilidade', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('queda: reconecta automaticamente com espera progressiva', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    provider.failConnect = new Error('rede');
    provider.drop('rede');
    expect(service.getStatus()).toMatchObject({ state: 'RECONNECTING', nextRetryInMs: 1000, attempt: 1 });
    await vi.advanceTimersByTimeAsync(1000); // falha de novo
    expect(service.getStatus()).toMatchObject({ state: 'RECONNECTING', nextRetryInMs: 2000, attempt: 2 });
    provider.failConnect = null;
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.getStatus().state).toBe('CONNECTED');
  });

  it('limite de tentativas: estado de erro, sem timers pendentes', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    provider.failConnect = new Error('rede');
    provider.drop();
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 8000);
    expect(service.getStatus().state).toBe('ERROR');
    const calls = provider.connectCalls;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(provider.connectCalls).toBe(calls); // nada mais tenta
  });

  it('desconectar durante a espera cancela a reconexão (sem conexões fantasmas)', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    provider.drop();
    await service.disconnect();
    const calls = provider.connectCalls;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(provider.connectCalls).toBe(calls);
    expect(service.getStatus().state).toBe('DISCONNECTED');
  });

  it('fim da transmissão: estado próprio e sem reconexão automática', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    provider.endStream();
    expect(service.getStatus().state).toBe('STREAM_ENDED');
    const calls = provider.connectCalls;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(provider.connectCalls).toBe(calls);
  });

  it('saúde: conexão silenciosa por tempo demais é reaberta', async () => {
    const { service, provider } = setup();
    await service.connect('maria');
    await vi.advanceTimersByTimeAsync(OPTS.healthTimeoutMs + OPTS.healthCheckMs);
    expect(['RECONNECTING', 'CONNECTED']).toContain(service.getStatus().state);
    expect(provider.connectCalls).toBeGreaterThanOrEqual(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(service.getStatus().state).toBe('CONNECTED');
    expect(provider.connectCalls).toBe(2);
  });

  it('eventos: repassa, atualiza espectadores/último evento e descarta duplicados', async () => {
    const { service, provider, events } = setup();
    await service.connect('maria');
    provider.emit(viewers('v1', 77));
    provider.emit(viewers('v1', 77)); // mesmo id
    expect(events).toHaveLength(1);
    expect(service.getStatus()).toMatchObject({ viewerCount: 77, lastEventSummary: '77 espectadores' });
    expect(service.counters.duplicates).toBe(1);
  });
});
