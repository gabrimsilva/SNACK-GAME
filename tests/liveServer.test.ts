/** Backend real (HTTP + WebSocket) com provedor simulado — sem acesso ao TikTok. */
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createSnakeServer } from '../server/createServer';
import { MockProvider } from '../server/providers/MockProvider';
import type { ServerMessage } from '../src/integration/liveProtocol';

const TOKEN = 'token-de-teste-123456';
let server: ReturnType<typeof createSnakeServer> | null = null;

async function start(provider = new MockProvider()) {
  server = createSnakeServer({ provider, adminToken: TOKEN, allowedOrigins: ['http://localhost:5173'], mappingFile: null });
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
    await until(() => c.msgs.some((m) => m.kind === 'mappings'));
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

  it('catálogo real atualiza mapeamentos (sugestão por nome fica inativa); edição validada', async () => {
    const provider = new MockProvider();
    provider.catalog = [
      { giftId: '5655', name: 'Rose', unitValue: 1, imageUrl: 'https://cdn.example/rose.png' },
      { giftId: '6064', name: 'Donut', unitValue: 30 },
    ];
    const { api } = await start(provider);
    expect((await api('POST', '/api/gifts/refresh')).status).toBe(400); // precisa estar conectado
    await api('POST', '/api/connect', { username: 'maria' });
    const r = await (await api('POST', '/api/gifts/refresh')).json();
    expect(r.linked).toBe(2);
    const rosa = r.mappings.find((m: { reference: string }) => m.reference === 'Rosa');
    expect(rosa).toMatchObject({ giftId: '5655', autoLinked: true, active: false });
    // id inventado (fora do catálogo) é recusado
    const bad = r.mappings.map((m: { reference: string }) => (m.reference === 'Rosa' ? { ...m, giftId: '1234' } : m));
    expect((await api('PUT', '/api/gifts/mappings', { mappings: bad })).status).toBe(400);
    const ok = r.mappings.map((m: { reference: string }) => (m.reference === 'Rosa' ? { ...m, active: true } : m));
    const saved = await (await api('PUT', '/api/gifts/mappings', { mappings: ok })).json();
    expect(saved.mappings.find((m: { reference: string }) => m.reference === 'Rosa').active).toBe(true);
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
