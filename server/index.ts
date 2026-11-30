/**
 * Backend do Snake Live — `npm run server`.
 * Mantém a conexão com o provedor de eventos da LIVE (TikFinity, conector ou
 * nenhum) e repassa eventos ao jogo via WebSocket. O jogo funciona normalmente
 * sem este servidor.
 */
import type { ProviderId, ProviderOption } from '../src/integration/liveProtocol';
import { loadConfig } from './config';
import { createSnakeServer } from './createServer';
import { ConnectorProvider } from './providers/ConnectorProvider';
import type { LiveProvider } from './providers/LiveProvider';
import { NoProvider } from './providers/NoProvider';
import { TikFinityProvider, validateTikFinityUrl } from './providers/TikFinityProvider';

const cfg = loadConfig();
let tikfinityUrl = validateTikFinityUrl(cfg.tikfinityUrl) ?? 'ws://localhost:21213/';

const factory = (id: ProviderId, url?: string): LiveProvider | null => {
  switch (id) {
    case 'none':
      return new NoProvider();
    case 'tikfinity': {
      const u = url === undefined ? tikfinityUrl : validateTikFinityUrl(url);
      if (!u) return null;
      tikfinityUrl = u;
      return new TikFinityProvider({ url: u });
    }
    case 'connector':
      return new ConnectorProvider({ signApiKey: cfg.signApiKey });
    default:
      return null; // 'official': reservado
  }
};

const listProviders = async (): Promise<ProviderOption[]> => {
  const conn = await new ConnectorProvider().availability();
  return [
    { id: 'none', label: 'Simulação', available: true, note: 'Sem eventos reais; use a simulação do jogo.' },
    { id: 'tikfinity', label: 'TikFinity', available: true, note: `API WebSocket local (${tikfinityUrl}).` },
    { id: 'connector', label: 'TikTok Live Connector', available: conn.ok, note: conn.note },
    { id: 'official', label: 'API oficial', available: false, note: 'Reservado para implementação futura.' },
  ];
};

const initialId: ProviderId = cfg.provider;
const provider = factory(initialId) ?? new NoProvider();

const server = createSnakeServer({
  provider,
  providerId: initialId,
  providerUrl: initialId === 'tikfinity' ? tikfinityUrl : undefined,
  providerFactory: factory,
  listProviders,
  adminToken: cfg.adminToken,
  host: cfg.host,
  port: cfg.port,
  allowedOrigins: cfg.allowedOrigins,
  interactionsFile: cfg.interactionsFile,
});

const port = await server.listen();
const avail = await server.service.refreshAvailability();
console.log(`[snake-live] servidor em http://${cfg.host}:${port} (WebSocket /live)`);
console.log(`[snake-live] provedor: ${provider.name} — ${avail.ok ? 'disponível' : 'indisponível'}${avail.note ? ` · ${avail.note}` : ''}`);
if (cfg.adminTokenGenerated) {
  console.log(`[snake-live] ADMIN_TOKEN não definido; token desta execução: ${cfg.adminToken}`);
  console.log('[snake-live] (defina ADMIN_TOKEN no arquivo .env para um token fixo)');
} else {
  console.log('[snake-live] token administrativo carregado do .env (não exibido).');
}

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
