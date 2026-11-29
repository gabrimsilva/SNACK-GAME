import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { validateMappings, type GiftCatalogEntry, type GiftMapping } from '../src/integration/liveProtocol';

/**
 * Referências provisórias (tabela inicial). NÃO contêm identificadores: um
 * presente só gera itens depois de vinculado a um `giftId` REAL do catálogo
 * da transmissão (pelo painel, ou por sugestão automática de nome a revisar).
 */
export const DEFAULT_MAPPINGS: GiftMapping[] = [
  { reference: 'Rosa', matchNames: ['rose', 'rosa'], action: 'APPLE', quantity: 3, active: false },
  { reference: 'Rosa vermelha', matchNames: ['red rose', 'rosa vermelha'], action: 'APPLE', quantity: 30, active: false },
  { reference: 'Dinossauro', matchNames: ['dinosaur', 'dinossauro'], action: 'BOMB', quantity: 30, active: false },
  { reference: 'Donut', matchNames: ['donut', 'doughnut'], action: 'APPLE', quantity: 90, active: false },
  { reference: 'Capivara', matchNames: ['capybara', 'capivara'], action: 'BOMB', quantity: 90, active: false },
  { reference: 'Presente especial', matchNames: [], action: 'APPLE', quantity: 300, active: false },
];

/** Persistência simples em JSON (arquivo local, fora do git). */
export class GiftMappingStore {
  private mappings: GiftMapping[];
  private catalog: GiftCatalogEntry[] = [];

  constructor(private readonly file: string | null) {
    this.mappings = this.load();
  }

  private load(): GiftMapping[] {
    if (this.file && existsSync(this.file)) {
      try {
        const parsed = validateMappings(JSON.parse(readFileSync(this.file, 'utf8')));
        if (parsed) return parsed;
      } catch {
        /* arquivo corrompido: volta ao padrão */
      }
    }
    return DEFAULT_MAPPINGS.map((m) => ({ ...m, matchNames: [...m.matchNames] }));
  }

  private save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.mappings, null, 2), 'utf8');
    renameSync(tmp, this.file);
  }

  list(): GiftMapping[] {
    return this.mappings.map((m) => ({ ...m, matchNames: [...m.matchNames] }));
  }

  getCatalog(): GiftCatalogEntry[] {
    return [...this.catalog];
  }

  /** Substitui todos os mapeamentos (validados). */
  replace(raw: unknown): GiftMapping[] | null {
    const parsed = validateMappings(raw);
    if (!parsed) return null;
    // Um presente só pode estar vinculado a um id que exista no catálogo carregado.
    if (this.catalog.length > 0) {
      const ids = new Set(this.catalog.map((g) => g.giftId));
      for (const m of parsed) if (m.giftId && !ids.has(m.giftId)) return null;
    }
    this.mappings = parsed;
    this.save();
    return this.list();
  }

  /**
   * Atualiza o catálogo (dados reais do provedor), atualiza nome/imagem/valor
   * dos presentes vinculados e SUGERE vínculos por nome exato (autoLinked),
   * que continuam inativos até serem revisados e ativados no painel.
   */
  setCatalog(gifts: GiftCatalogEntry[]): { linked: number } {
    this.catalog = gifts;
    const byId = new Map(gifts.map((g) => [g.giftId, g]));
    const byName = new Map(gifts.map((g) => [g.name.trim().toLowerCase(), g]));
    let linked = 0;
    for (const m of this.mappings) {
      const known = m.giftId ? byId.get(m.giftId) : undefined;
      if (known) {
        m.giftName = known.name;
        m.imageUrl = known.imageUrl;
        m.unitValue = known.unitValue;
        continue;
      }
      if (m.giftId) continue; // id vinculado que não está no catálogo desta sala
      const hit = m.matchNames.map((n) => byName.get(n.toLowerCase())).find(Boolean);
      if (hit) {
        m.giftId = hit.giftId;
        m.giftName = hit.name;
        m.imageUrl = hit.imageUrl;
        m.unitValue = hit.unitValue;
        m.autoLinked = true;
        m.active = false; // precisa de revisão antes de executar ações
        linked++;
      }
    }
    this.save();
    return { linked };
  }
}
