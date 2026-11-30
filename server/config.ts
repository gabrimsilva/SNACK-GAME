import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

/** Configuração do backend — somente variáveis de ambiente (nada no frontend). */
export interface ServerConfig {
  host: string;
  port: number;
  /** Token do painel administrativo (header x-admin-token). */
  adminToken: string;
  adminTokenGenerated: boolean;
  /** Origens permitidas para o painel (além de requisições sem Origin). */
  allowedOrigins: string[];
  /** Provedor de eventos inicial: none | tikfinity | connector. */
  provider: 'none' | 'tikfinity' | 'connector';
  /** Endereço da API WebSocket do TikFinity (somente localhost). */
  tikfinityUrl: string;
  /** Chave opcional do serviço de assinatura usado pelo conector (se exigido). */
  signApiKey?: string;
  /** JSON local das configurações de interação do chat. */
  interactionsFile: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  // .env opcional (Node ≥ 20.12): nunca versionado.
  try {
    (process as unknown as { loadEnvFile?: (p?: string) => void }).loadEnvFile?.('.env');
  } catch {
    /* sem .env */
  }
  const token = env.ADMIN_TOKEN?.trim();
  return {
    host: env.SNAKE_SERVER_HOST ?? '127.0.0.1',
    port: Number(env.SNAKE_SERVER_PORT ?? 8787),
    adminToken: token && token.length >= 12 ? token : randomBytes(18).toString('base64url'),
    adminTokenGenerated: !(token && token.length >= 12),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    provider: env.LIVE_PROVIDER === 'connector' ? 'connector' : env.LIVE_PROVIDER === 'tikfinity' ? 'tikfinity' : 'none',
    tikfinityUrl: env.TIKFINITY_URL?.trim() || 'ws://localhost:21213/',
    signApiKey: env.TIKTOK_SIGN_API_KEY?.trim() || undefined,
    interactionsFile: resolve(env.INTERACTIONS_FILE ?? 'server/data/interactions.local.json'),
  };
}
