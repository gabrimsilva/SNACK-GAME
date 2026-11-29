/**
 * Backend do Snake Live — `npm run server`.
 * Mantém a conexão com o TikTok LIVE (quando configurada) e repassa eventos ao
 * jogo via WebSocket. O jogo funciona normalmente sem este servidor.
 */
import { loadConfig } from './config';
import { createSnakeServer } from './createServer';
import { ConnectorProvider } from './providers/ConnectorProvider';
import type { LiveProvider } from './providers/LiveProvider';
import { NoProvider } from './providers/NoProvider';

const cfg = loadConfig();
const provider: LiveProvider =
  cfg.provider === 'connector' ? new ConnectorProvider({ signApiKey: cfg.signApiKey }) : new NoProvider();

const server = createSnakeServer({
  provider,
  adminToken: cfg.adminToken,
  host: cfg.host,
  port: cfg.port,
  allowedOrigins: cfg.allowedOrigins,
  mappingFile: cfg.mappingFile,
});

const port = await server.listen();
const avail = await server.service.refreshAvailability();
console.log(`[snake-live] servidor em http://${cfg.host}:${port} (WebSocket /live)`);
console.log(`[snake-live] provedor: ${provider.name} — ${avail.ok ? 'disponível' : 'indisponível'}${avail.note ? ` · ${avail.note}` : ''}`);
if (cfg.adminTokenGenerated) {
  console.log(`[snake-live] ADMIN_TOKEN não definido; token desta execução: ${cfg.adminToken}`);
  console.log('[snake-live] (defina ADMIN_TOKEN no arquivo .env para um token fixo)');
}

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
