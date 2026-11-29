import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ProviderId, ProviderOption, ServerMessage } from '../src/integration/liveProtocol';
import { GiftMappingStore } from './giftMappingStore';
import type { LiveProvider } from './providers/LiveProvider';
import { TikTokLiveService, type ServiceOptions } from './TikTokLiveService';

/** Cria um provedor pelo id (null = indisponível/reservado). */
export type ProviderFactory = (id: ProviderId, url?: string) => LiveProvider | null;

export interface SnakeServerOptions {
  provider: LiveProvider;
  /** Id do provedor inicial (padrão: none). */
  providerId?: ProviderId;
  /** Endereço do TikFinity atual (exibido no painel). */
  providerUrl?: string;
  /** Permite trocar de provedor pelo painel. */
  providerFactory?: ProviderFactory;
  /** Lista de opções do seletor (com disponibilidade). */
  listProviders?: () => Promise<ProviderOption[]>;
  adminToken: string;
  host?: string;
  port?: number;
  allowedOrigins?: string[];
  mappingFile?: string | null;
  service?: Partial<ServiceOptions>;
}

const MAX_BODY = 64 * 1024;

/**
 * Backend local do Snake Live:
 * - REST administrativo em /api/* (protegido por x-admin-token + checagem de Origin);
 * - WebSocket em /live: o jogo recebe status, eventos normalizados, catálogo,
 *   mapeamentos e registros. O WebSocket é somente leitura (não aceita comandos).
 */
export function createSnakeServer(opts: SnakeServerOptions) {
  const service = new TikTokLiveService(opts.provider, opts.service, opts.providerId ?? 'none', opts.providerUrl);
  const store = new GiftMappingStore(opts.mappingFile ?? null);
  const allowed = new Set(opts.allowedOrigins ?? []);
  const clients = new Set<WebSocket>();

  const broadcast = (msg: ServerMessage) => {
    const data = JSON.stringify(msg);
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data);
  };
  service.onStatus((status) => broadcast({ kind: 'status', status }));
  service.onEvent((event) => broadcast({ kind: 'event', event }));
  service.onLog((entry) => broadcast({ kind: 'log', entry }));

  const tokenOk = (req: IncomingMessage) => {
    const got = Buffer.from(String(req.headers['x-admin-token'] ?? ''));
    const want = Buffer.from(opts.adminToken);
    return got.length === want.length && timingSafeEqual(got, want);
  };
  const originOk = (req: IncomingMessage) => {
    const origin = req.headers.origin;
    return !origin || allowed.has(origin);
  };
  const send = (res: ServerResponse, code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) =>
    new Promise<unknown>((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('corpo muito grande'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        if (chunks.length === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('JSON inválido'));
        }
      });
      req.on('error', reject);
    });

  const http = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'não encontrado' });
    if (!originOk(req)) return send(res, 403, { error: 'origem não permitida' });
    if (url.pathname === '/api/health') return send(res, 200, { ok: true });
    if (!tokenOk(req)) return send(res, 401, { error: 'token administrativo inválido' });
    try {
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
      const b = (body ?? {}) as Record<string, unknown>;
      switch (`${req.method} ${url.pathname}`) {
        case 'GET /api/status':
          return send(res, 200, service.getStatus());
        case 'POST /api/connect':
          return send(res, 200, await service.connect(String(b.username ?? '')));
        case 'POST /api/disconnect':
          await service.disconnect();
          return send(res, 200, service.getStatus());
        case 'GET /api/providers':
          return send(res, 200, { providers: opts.listProviders ? await opts.listProviders() : [], current: service.getStatus() });
        case 'POST /api/provider': {
          const id = String(b.provider ?? '') as ProviderId;
          if (!['none', 'tikfinity', 'connector', 'official'].includes(id)) return send(res, 400, { error: 'provedor desconhecido' });
          if (id === 'official') return send(res, 400, { error: 'API oficial: reservado para implementação futura.' });
          if (!opts.providerFactory) return send(res, 400, { error: 'troca de provedor indisponível' });
          const url = b.url === undefined ? undefined : String(b.url);
          const p = opts.providerFactory(id, url);
          if (!p) return send(res, 400, { error: 'configuração inválida (endereço do TikFinity deve ser ws://localhost:PORTA/)' });
          const shownUrl = id === 'tikfinity' ? (p as unknown as { opts?: { url?: string } }).opts?.url : undefined;
          return send(res, 200, await service.setProvider(p, id, shownUrl));
        }
        case 'POST /api/test':
          return send(res, 200, await service.test(b.username === undefined ? undefined : String(b.username)));
        case 'GET /api/gifts':
          return send(res, 200, { catalog: store.getCatalog(), mappings: store.list() });
        case 'POST /api/gifts/refresh': {
          const gifts = await service.fetchGifts();
          const r = store.setCatalog(gifts);
          broadcast({ kind: 'catalog', gifts: store.getCatalog() });
          broadcast({ kind: 'mappings', mappings: store.list() });
          return send(res, 200, { catalog: store.getCatalog(), mappings: store.list(), ...r });
        }
        case 'PUT /api/gifts/mappings': {
          const saved = store.replace(b.mappings);
          if (!saved) return send(res, 400, { error: 'mapeamentos inválidos (ou id fora do catálogo)' });
          broadcast({ kind: 'mappings', mappings: saved });
          return send(res, 200, { mappings: saved });
        }
        default:
          return send(res, 404, { error: 'rota não encontrada' });
      }
    } catch (err) {
      return send(res, 400, { error: String((err as Error).message ?? err).slice(0, 200) });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/live' || !originOk(req)) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      ws.on('close', () => clients.delete(ws));
      ws.on('error', () => clients.delete(ws));
      // Somente leitura: o único pedido aceito é "ping" (saúde da conexão).
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(String(raw)) as { kind?: unknown };
          if (msg?.kind === 'ping') ws.send(JSON.stringify({ kind: 'pong', at: Date.now() }));
        } catch {
          /* ignorado: o canal não aceita outros comandos */
        }
      });
      const hello: ServerMessage[] = [
        { kind: 'status', status: service.getStatus() },
        { kind: 'catalog', gifts: store.getCatalog() },
        { kind: 'mappings', mappings: store.list() },
      ];
      for (const m of hello) ws.send(JSON.stringify(m));
    });
  });

  return {
    service,
    store,
    get clientCount() {
      return clients.size;
    },
    async listen(): Promise<number> {
      await new Promise<void>((r) => http.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', r));
      return (http.address() as AddressInfo).port;
    },
    async close(): Promise<void> {
      await service.disconnect('servidor encerrado').catch(() => undefined);
      for (const ws of clients) ws.terminate();
      wss.close();
      await new Promise<void>((r) => http.close(() => r()));
    },
  };
}
