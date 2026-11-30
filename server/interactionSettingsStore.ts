import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_INTERACTIONS, validateInteractionSettings, type InteractionSettings } from '../src/integration/liveProtocol';

/**
 * Configurações das interações gratuitas do chat, persistidas num JSON local
 * (fora do git). Não existe nenhuma configuração que vincule presentes a
 * recompensas no jogo.
 */
export class InteractionSettingsStore {
  private settings: InteractionSettings;

  constructor(private readonly file: string | null) {
    this.settings = this.load();
  }

  private load(): InteractionSettings {
    if (this.file && existsSync(this.file)) {
      try {
        const parsed = validateInteractionSettings(JSON.parse(readFileSync(this.file, 'utf8')));
        if (parsed) return parsed;
      } catch {
        /* arquivo corrompido: volta ao padrão */
      }
    }
    return { ...DEFAULT_INTERACTIONS };
  }

  get(): InteractionSettings {
    return { ...this.settings };
  }

  /** Substitui as configurações (validadas). null = inválidas. */
  replace(raw: unknown): InteractionSettings | null {
    const parsed = validateInteractionSettings(raw);
    if (!parsed) return null;
    this.settings = parsed;
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(parsed, null, 2), 'utf8');
      renameSync(tmp, this.file);
    }
    return this.get();
  }
}
