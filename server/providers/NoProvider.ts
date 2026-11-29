import type { LiveProvider } from './LiveProvider';

/** Nenhum provedor configurado: o jogo segue no modo simulação/autônomo. */
export class NoProvider implements LiveProvider {
  readonly name = 'nenhum';
  async availability() {
    return {
      ok: false,
      note: 'Nenhum provedor de LIVE configurado (LIVE_PROVIDER). Veja docs/TIKTOK_LIVE.md.',
    };
  }
  async connect(): Promise<never> {
    throw new Error('Nenhum provedor de LIVE configurado.');
  }
  async disconnect() {}
  async fetchGifts() {
    return [];
  }
}
