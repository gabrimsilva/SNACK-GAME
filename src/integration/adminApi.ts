import type { ConnectionStatus, GiftCatalogEntry, GiftMapping, ProviderId, ProviderOption } from './liveProtocol';

/**
 * Cliente das rotas administrativas do backend. O token fica só na sessão do
 * navegador (sessionStorage) — nunca no código, e nenhuma senha do TikTok é
 * pedida ou enviada.
 */
const KEY = 'snake-live:admin-token';

export function getAdminToken(): string {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function setAdminToken(t: string): void {
  try {
    sessionStorage.setItem(KEY, t.trim());
  } catch {
    /* sem storage: token só em memória nesta aba */
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-admin-token': getAdminToken() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(data.error ?? `HTTP ${res.status}`));
  return data as T;
}

export const adminApi = {
  status: () => call<ConnectionStatus>('GET', '/api/status'),
  connect: (username: string) => call<ConnectionStatus>('POST', '/api/connect', { username }),
  disconnect: () => call<ConnectionStatus>('POST', '/api/disconnect'),
  providers: () => call<{ providers: ProviderOption[]; current: ConnectionStatus }>('GET', '/api/providers'),
  setProvider: (provider: ProviderId, url?: string) =>
    call<ConnectionStatus>('POST', '/api/provider', url === undefined ? { provider } : { provider, url }),
  test: (username?: string) => call<{ ok: boolean; message: string }>('POST', '/api/test', { username }),
  gifts: () => call<{ catalog: GiftCatalogEntry[]; mappings: GiftMapping[] }>('GET', '/api/gifts'),
  refreshGifts: () =>
    call<{ catalog: GiftCatalogEntry[]; mappings: GiftMapping[]; linked: number }>('POST', '/api/gifts/refresh'),
  saveMappings: (mappings: GiftMapping[]) => call<{ mappings: GiftMapping[] }>('PUT', '/api/gifts/mappings', { mappings }),
};
