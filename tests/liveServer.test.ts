/** Backend real (HTTP + WebSocket) com provedor simulado — sem acesso ao TikTok. */
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createSnakeServer } from '../server/createServer';
import { MockProvider } from '../server/providers/MockProvider';
import { DEFAULT_INTERACTIONS, type ServerMessage } from '../src/integration/liveProtocol';

const TOKEN = 'token-de-teste-123456';
let server: ReturnType<typeof createSnakeServer> | null = null;

async function start(provider = new MockProvider()) {
  server = createSnakeServer({ provider, adminToken: TOKEN, allowedOrigins: ['http://localhost:5173'], interactionsFile: null });
  const port = await server.listen();
  const api = (method: string, path: string, body?: unknown, token = TOKEN, origin?: string) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-admin-token': token, ...(origin ? { origin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { port, api, provider };
}

function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live`);
  const msgs: ServerMessage[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(String(d))));
  const opened = new Promise<void>((r) => ws.on('open', () => r()));
  return { ws, msgs, opened };
}

const until = async (fn: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

afterEach(async () => {
  await server?.close();
  server = null;
});

describe('servidor local', () => {
  it('rotas administrativas exigem token; origem estranha é bloqueada', async () => {
    const { api } = await start();
    expect((await api('GET', '/api/status', undefined, 'errado')).status).toBe(401);
    expect((await api('GET', '/api/status', undefined, TOKEN, 'https://site-malicioso.com')).status).toBe(403);
    expect((await api('GET', '/api/status')).status).toBe(200);
  });

  it('conectar/desconectar e eventos chegando ao jogo pelo WebSocket', async () => {
    const { api, port, provider } = await start();
    const c = client(port);
    await c.opened;
    await until(() => c.msgs.some((m) => m.kind === 'settings'));
    const st = await (await api('POST', '/api/connect', { username: 'maria' })).json();
    expect(st.state).toBe('CONNECTED');
    provider.emit({
      type: 'gift',
      eventId: 'g1',
      origin: 'REAL',
      at: Date.now(),
      user: { userId: '1', username: 'maria', displayName: 'Maria' },
      giftId: '5655',
      giftName: 'Rose',
      repeatCount: 1,
      repeatEnd: true,
      streakable: false,
    });
    await until(() => c.msgs.some((m) => m.kind === 'event'));
    expect(c.msgs.filter((m) => m.kind === 'status').at(-1)).toMatchObject({ status: { state: 'CONNECTED' } });
    await api('POST', '/api/disconnect');
    await until(() => c.msgs.some((m) => m.kind === 'status' && m.status.state === 'DISCONNECTED'));
    c.ws.close();
  });

  it('configurações das interações: leitura, edição validada e envio ao jogo; rotas de presentes não existem', async () => {
    const { api, port } = await start();
    const c = client(port);
    await c.opened;
    await until(() => c.msgs.some((m) => m.kind === 'settings'));
    expect(c.msgs.find((m) => m.kind === 'settings')).toMatchObject({ settings: DEFAULT_INTERACTIONS });
    expect((await api('GET', '/api/interactions', undefined, 'errado')).status).toBe(401);
    expect(await (await api('GET', '/api/interactions')).json()).toEqual({ settings: DEFAULT_INTERACTIONS });
    expect((await api('PUT', '/api/interactions', { settings: { ...DEFAULT_INTERACTIONS, applesPerCommand: 999 } })).status).toBe(400);
    const next = { ...DEFAULT_INTERACTIONS, applesPerCommand: 5, userCooldownMs: 60_000 };
    expect(await (await api('PUT', '/api/interactions', { settings: next })).json()).toEqual({ settings: next });
    await until(() => c.msgs.some((m) => m.kind === 'settings' && m.settings.applesPerCommand === 5));
    for (const path of ['/api/gifts', '/api/gifts/refresh', '/api/gifts/mappings']) {
      expect((await api(path === '/api/gifts' ? 'GET' : 'POST', path)).status).toBe(404);
    }
    c.ws.close();
  });

  it('itens manuais: exigem token, são validados e chegam a todas as telas', async () => {
    const { api, port } = await start();
    const c1 = client(port);
    const c2 = client(port);
    await Promise.all([c1.opened, c2.opened]);
    await until(() => server!.clientCount === 2);
    expect((await api('POST', '/api/items', { item: 'apple', count: 30 }, 'errado')).status).toBe(401);
    for (const bad of [{ item: 'apple', count: 0 }, { item: 'apple', count: 501 }, { item: 'apple', count: 2.5 }, { item: 'rosa', count: 3 }, {}]) {
      expect((await api('POST', '/api/items', bad)).status).toBe(400);
    }
    expect(await (await api('POST', '/api/items', { item: 'bomb', count: 90 })).json()).toMatchObject({ ok: true, screens: 2 });
    for (const c of [c1, c2]) await until(() => c.msgs.some((m) => m.kind === 'items' && m.items.item === 'bomb' && m.items.count === 90));
    c1.ws.close();
    c2.ws.close();
  });

  it('WebSocket é somente leitura e responde ao ping de saúde', async () => {
    const { port } = await start();
    const c = client(port);
    await c.opened;
    c.ws.send('{"kind":"connect","username":"x"}'); // ignorado
    c.ws.send('{"kind":"ping"}');
    await until(() => c.msgs.some((m) => m.kind === 'pong'));
    expect(server!.service.getStatus().state).toBe('DISCONNECTED');
    c.ws.close();
  });
});
