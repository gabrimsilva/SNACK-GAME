/**
 * TikFinityProvider — testado contra um servidor WebSocket local que imita a
 * API documentada do TikFinity ({ event, data } com dados no formato do
 * TikTok-Live-Connector). Nenhuma transmissão real é usada aqui.
 */
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as WsSocket } from 'ws';
import { createSnakeServer } from '../server/createServer';
import { NoProvider } from '../server/providers/NoProvider';
import { normalizeTikFinity, TikFinityProvider, validateTikFinityUrl } from '../server/providers/TikFinityProvider';
import { TikTokLiveService } from '../server/TikTokLiveService';
import { countByOrigin } from '../src/engine/naturalSpawner';
import { createGame } from '../src/game';
import { HighlightQueue } from '../src/integration/HighlightQueue';
import { LiveController } from '../src/integration/LiveController';
import type { NormalizedLiveEvent } from '../src/integration/liveProtocol';
import { SupporterTracker } from '../src/integration/supporters';
import { INSTANT } from './helpers';

const until = async (fn: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Servidor que imita o TikFinity Desktop. */
async function fakeTikFinity(port = 0) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  await new Promise<void>((r) => wss.on('listening', () => r()));
  const clients = new Set<WsSocket>();
  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
  });
  return {
    port: (wss.address() as AddressInfo).port,
    clients,
    send(event: string, data: Record<string, unknown>) {
      for (const c of clients) c.send(JSON.stringify({ event, data }));
    },
    raw(text: string) {
      for (const c of clients) c.send(text);
    },
    async close() {
      for (const c of clients) c.terminate();
      await new Promise<void>((r) => wss.close(() => r()));
    },
  };
}

let seq = 1000;
const realGift = (over: Record<string, unknown> = {}) => ({
  msgId: `${++seq}`,
  createTime: Date.now(),
  userId: '6987654321',
  uniqueId: 'maria.live',
  nickname: 'Maria',
  profilePictureUrl: 'https://p16.example/maria.jpg',
  giftId: 5655,
  giftName: 'Rose',
  repeatCount: 1,
  repeatEnd: false,
  giftType: 1,
  diamondCount: 1,
  giftPictureUrl: 'https://p16.example/rose.png',
  ...over,
});

const realChat = (comment: string, over: Record<string, unknown> = {}) => ({
  msgId: `${++seq}`,
  createTime: Date.now(),
  userId: '6987654321',
  uniqueId: 'maria.live',
  nickname: 'Maria',
  comment,
  ...over,
});

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe('TikFinity — endereço', () => {
  it('aceita só ws(s):// em localhost (o app roda no mesmo computador)', () => {
    expect(validateTikFinityUrl('ws://localhost:21213/')).toBe('ws://localhost:21213/');
    expect(validateTikFinityUrl('ws://127.0.0.1:21213')).toBe('ws://127.0.0.1:21213/');
    expect(validateTikFinityUrl('http://localhost:21213/')).toBeNull();
    expect(validateTikFinityUrl('ws://servidor-remoto.com:21213/')).toBeNull();
    expect(validateTikFinityUrl('ws://user:senha@localhost:21213/')).toBeNull();
    expect(new TikFinityProvider().opts.url).toBe('ws://localhost:21213/');
  });
});

describe('TikFinity — normalização (formato TikTok-Live-Connector)', () => {
  it('presente com marcadores de transmissão vira REAL, com os campos do provedor', () => {
    const e = normalizeTikFinity('gift', realGift({ msgId: '77', repeatCount: 4 }))!;
    expect(e).toMatchObject({
      type: 'gift',
      origin: 'REAL',
      eventId: 'tf:gift:77',
      giftId: '5655',
      giftName: 'Rose',
      repeatCount: 4,
      repeatEnd: false,
      streakable: true,
      unitValue: 1,
      giftImageUrl: 'https://p16.example/rose.png',
      user: { userId: '6987654321', username: 'maria.live', displayName: 'Maria', avatarUrl: 'https://p16.example/maria.jpg' },
    });
    expect(e.unverified).toBeUndefined();
  });

  it('presente sem combo (giftType ≠ 1) termina no próprio evento', () => {
    const e = normalizeTikFinity('gift', realGift({ giftType: 2, repeatEnd: false }))!;
    expect(e).toMatchObject({ streakable: false, repeatEnd: true });
  });

  it('sem msgId/createTime/userId: origem NÃO confirmada (nunca REAL)', () => {
    const { msgId: _m, createTime: _c, ...semMarcadores } = realGift();
    void _m;
    void _c;
    const e = normalizeTikFinity('gift', semMarcadores)!;
    expect(e.origin).toBe('SIMULATED');
    expect(e.unverified).toBe(true);
    expect(e.eventId.startsWith('tf-unverified:')).toBe(true);
  });

  it('like, chat, follow, share, subscribe e roomUser; nada é inventado', () => {
    const u = { msgId: '1', createTime: 1_700_000_000, userId: '9', uniqueId: 'joao', nickname: 'João' };
    expect(normalizeTikFinity('like', { ...u, likeCount: 15, totalLikeCount: 300 })).toMatchObject({ type: 'like', count: 15, totalLikes: 300 });
    expect(normalizeTikFinity('chat', { ...u, comment: 'oi' })).toMatchObject({ type: 'chat', comment: 'oi' });
    expect(normalizeTikFinity('follow', u)).toMatchObject({ type: 'follow' });
    expect(normalizeTikFinity('share', u)).toMatchObject({ type: 'share' });
    expect(normalizeTikFinity('subscribe', u)).toMatchObject({ type: 'subscribe' });
    expect(normalizeTikFinity('roomUser', { viewerCount: 321 })).toMatchObject({ type: 'viewers', viewerCount: 321 });
    // createTime em segundos → milissegundos
    expect(normalizeTikFinity('chat', { ...u, comment: 'x' })!.at).toBe(1_700_000_000_000);
    // ausência de campo não vira valor inventado
    expect((normalizeTikFinity('gift', realGift({ diamondCount: undefined })) as Extract<NormalizedLiveEvent, { type: 'gift' }>).unitValue).toBeUndefined();
    expect(normalizeTikFinity('like', u)).toBeNull(); // sem likeCount
    expect(normalizeTikFinity('evento-desconhecido', u)).toBeNull();
  });
});

describe('TikFinity — conexão real por WebSocket (servidor local simulado)', () => {
  it('conecta sem @username e recebe eventos (presentes são normalizados, mas não catalogados)', async () => {
    const tf = await fakeTikFinity();
    cleanups.push(() => tf.close());
    const provider = new TikFinityProvider({ url: `ws://127.0.0.1:${tf.port}/` });
    const service = new TikTokLiveService(provider, { baseDelayMs: 50 });
    cleanups.push(() => service.disconnect());
    const events: NormalizedLiveEvent[] = [];
    service.onEvent((e) => events.push(e));
    const st = await service.connect('');
    expect(st.state).toBe('CONNECTED');
    expect(st.needsUsername).toBe(false);
    expect(service.getStatus().streamState).toBe('UNKNOWN'); // conexão ≠ transmissão
    await until(() => tf.clients.size === 1);
    tf.send('roomUser', { viewerCount: 55 });
    tf.send('gift', realGift({ msgId: 'a1' }));
    tf.raw('isto não é json');
    await until(() => events.length >= 2);
    expect(service.getStatus()).toMatchObject({ viewerCount: 55, streamState: 'RECEIVING' });
    expect(provider.counters.invalid).toBe(1);
    expect(events.find((e) => e.type === 'gift')).toMatchObject({ origin: 'REAL', giftName: 'Rose' });
  });

  it('chat real pelo TikFinity: !maçã gera 3 maçãs; reenvio duplicado e spam não geram mais; presentes nada', async () => {
    const tf = await fakeTikFinity();
    cleanups.push(() => tf.close());
    const service = new TikTokLiveService(new TikFinityProvider({ url: `ws://127.0.0.1:${tf.port}/` }), { baseDelayMs: 50 });
    cleanups.push(() => service.disconnect());
    const engine = createGame({ seed: 2, ...INSTANT, specialEventsEnabled: false });
    const live = new LiveController({ dispatch: (c) => engine.dispatch(c), tracker: new SupporterTracker(), highlights: new HighlightQueue() });
    live.setMode('TIKTOK_LIVE');
    service.onEvent((event) => live.handleServer({ kind: 'event', event }));
    await service.connect('');
    await until(() => tf.clients.size === 1);
    tf.send('chat', realChat('!maçã', { msgId: 'm1' }));
    tf.send('chat', realChat('!maçã', { msgId: 'm1' })); // mensagem duplicada
    tf.send('chat', realChat('!bomba', { msgId: 'm2' })); // spam (mesmo espectador, < 30 s)
    tf.send('chat', realChat('!bomba', { msgId: 'm3', userId: '111', uniqueId: 'joao', nickname: 'João' }));
    const g = { groupId: 'combo1' };
    tf.send('gift', realGift({ ...g, msgId: 'c1', repeatCount: 1 }));
    tf.send('gift', realGift({ ...g, msgId: 'c2', repeatCount: 10, repeatEnd: true }));
    tf.send('like', { msgId: 'l1', createTime: Date.now(), userId: '111', uniqueId: 'joao', likeCount: 50 });
    tf.send('follow', { msgId: 'f1', createTime: Date.now(), userId: '111', uniqueId: 'joao' });
    tf.send('share', { msgId: 's1', createTime: Date.now(), userId: '111', uniqueId: 'joao' });
    await until(() => live.history.filter((h) => h.origin === 'REAL').length >= 8);
    const c = countByOrigin(engine.getState());
    expect(c.giftApples).toBe(3);
    expect(c.giftBombs).toBe(3);
    expect(service.counters.duplicates).toBe(1);
    expect(live.commands.stats).toMatchObject({ applied: 2 });
    expect(live.commands.stats.ignored.cooldown).toBe(1);
  });

  it('TikFinity fechado: tenta de novo com espera progressiva e conecta quando o app abre', async () => {
    const probe = await fakeTikFinity();
    const port = probe.port;
    await probe.close(); // porta livre: "app fechado"
    const service = new TikTokLiveService(new TikFinityProvider({ url: `ws://127.0.0.1:${port}/` }), {
      baseDelayMs: 60,
      maxDelayMs: 200,
      maxAttempts: 20,
    });
    cleanups.push(() => service.disconnect());
    const st = await service.connect('');
    expect(st.state).toBe('RECONNECTING');
    expect(st.error).toMatch(/TikFinity não encontrado.*abra o TikFinity Desktop/);
    const tf = await fakeTikFinity(port); // o app abriu
    cleanups.push(() => tf.close());
    await until(() => service.getStatus().state === 'CONNECTED', 5000);
  });

  it('queda do TikFinity: reconecta sozinho; o jogo continua rodando', async () => {
    const tf = await fakeTikFinity();
    const port = tf.port;
    const service = new TikTokLiveService(new TikFinityProvider({ url: `ws://127.0.0.1:${port}/` }), { baseDelayMs: 60, maxDelayMs: 200, maxAttempts: 30 });
    cleanups.push(() => service.disconnect());
    await service.connect('');
    await until(() => tf.clients.size === 1);
    const engine = createGame({ seed: 3, ...INSTANT });
    await tf.close(); // caiu
    await until(() => service.getStatus().state === 'RECONNECTING');
    for (let i = 0; i < 100; i++) engine.update(1000 / 12); // jogo segue
    expect(engine.getState().tick).toBeGreaterThan(50);
    const back = await fakeTikFinity(port);
    cleanups.push(() => back.close());
    await until(() => service.getStatus().state === 'CONNECTED', 5000);
  });
});

describe('TikFinity — eventos de teste (origem não confirmada)', () => {
  const setup = () => {
    const engine = createGame({ seed: 4, ...INSTANT, specialEventsEnabled: false });
    const tracker = new SupporterTracker();
    const live = new LiveController({ dispatch: (c) => engine.dispatch(c), tracker, highlights: new HighlightQueue() });
    live.setMode('TIKTOK_LIVE');
    const { msgId: _m, ...semId } = realChat('!maca');
    void _m;
    const ev = normalizeTikFinity('chat', semId)!;
    return { engine, tracker, live, ev };
  };

  it('por padrão: registrado, sem gerar itens e sem entrar em ranking', () => {
    const { engine, tracker, live, ev } = setup();
    live.handleServer({ kind: 'event', event: ev });
    expect(countByOrigin(engine.getState()).giftApples).toBe(0);
    expect(live.history[0]).toMatchObject({ status: 'ignored' });
    expect(live.history[0].summary).toMatch(/não confirmada/);
    expect(tracker.topParticipants(5, 'round', 'REAL')).toEqual([]);
  });

  it('opção ligada: aplicado como SIMULADO — nunca como REAL', () => {
    const { engine, tracker, live, ev } = setup();
    live.setUnverifiedPolicy('simulate');
    live.handleServer({ kind: 'event', event: ev });
    expect(countByOrigin(engine.getState()).giftApples).toBe(3);
    expect(tracker.topParticipants(5, 'round', 'REAL')).toEqual([]);
    expect(tracker.topParticipants(5, 'round', 'SIMULATED')).toHaveLength(1);
  });
});

describe('seletor de provedor (servidor)', () => {
  it('troca para TikFinity; recusa endereço remoto e a API oficial (reservada)', async () => {
    const server = createSnakeServer({
      provider: new NoProvider(),
      adminToken: 'token-de-teste-123456',
      interactionsFile: null,
      providerFactory: (id, url) => {
        if (id === 'none') return new NoProvider();
        if (id === 'tikfinity') {
          const u = url === undefined ? 'ws://localhost:21213/' : validateTikFinityUrl(url);
          return u ? new TikFinityProvider({ url: u }) : null;
        }
        return null;
      },
    });
    const port = await server.listen();
    cleanups.push(() => server.close());
    const call = (body: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/provider`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': 'token-de-teste-123456' },
        body: JSON.stringify(body),
      });
    const ok = await (await call({ provider: 'tikfinity', url: 'ws://localhost:21213/' })).json();
    expect(ok).toMatchObject({ providerId: 'tikfinity', provider: 'TikFinity', providerUrl: 'ws://localhost:21213/', needsUsername: false });
    expect((await call({ provider: 'tikfinity', url: 'ws://evil.example:21213/' })).status).toBe(400);
    expect((await call({ provider: 'official' })).status).toBe(400);
    expect((await call({ provider: 'none' })).status).toBe(200);
  });
});
