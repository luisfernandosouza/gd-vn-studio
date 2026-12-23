/**
 * Confiança de um plugin (Plugin SDK §4.3), com a mesma regra no Studio e no Build System. Sem
 * dependências do Node, para o Studio poder importar.
 *
 * O lock vem com o projeto, que pode ser de outra pessoa: o campo `trust` dele não prova nada. Só roda sem
 * perguntar o pacote que o catálogo oficial confirma; o resto precisa de uma confirmação feita nesta
 * máquina. A confirmação fica em `.vnstudio/plugin-trust.json` e leva o identificador da máquina
 * (`~/.vnstudio/machine-id`), então um arquivo copiado ou enviado junto com o projeto não vale.
 */
import type { CatalogIndex } from './catalog.js';

export const TRUST_FILE = '.vnstudio/plugin-trust.json';

export interface TrustRecord {
  version: string;
  integrity?: string;
  embedded?: boolean;
  /** Vínculo de desenvolvimento: a pasta confirmada (o código dela muda a cada edição). */
  linked?: string;
  /** Máquina em que a confirmação foi dada. */
  machine?: string;
  at: string;
}

export interface TrustFile {
  trust_version: 1;
  confirmed: Record<string, TrustRecord>;
}

/** O que a regra precisa saber de uma entrada do lock. */
export interface TrustSubject {
  version: string;
  resolved: string;
  integrity?: string;
  trust?: 'official' | 'reviewed' | 'local';
  embedded?: boolean;
  link?: boolean;
}

/**
 * A entrada que vale para um plugin: a do lock local, se houver. `link` só existe no lock local, que é desta
 * máquina; no `plugin-lock.json`, que vem com o projeto, ele é ignorado.
 */
export function effectiveEntry<T extends TrustSubject>(lock: T | undefined, local: T | undefined): T | undefined {
  if (local) return local;
  if (!lock?.link) return lock;
  const rest = { ...lock };
  delete rest.link;
  return rest;
}

export function parseTrustFile(text: string | undefined): TrustFile {
  try {
    const raw = JSON.parse(text ?? '') as Partial<TrustFile>;
    return { trust_version: 1, confirmed: raw.confirmed && typeof raw.confirmed === 'object' ? raw.confirmed : {} };
  } catch {
    return { trust_version: 1, confirmed: {} };
  }
}

/** A máquina já confirmou este pacote? O embutido vale por id: o código é do projeto e muda a cada edição. */
export function isConfirmed(file: TrustFile, machine: string, id: string, entry: TrustSubject): boolean {
  const rec = file.confirmed[id];
  if (!rec || !machine || rec.machine !== machine) return false;
  if (entry.link) return rec.linked === entry.resolved;
  // `embedded` só vale para uma pasta: um lock trocado não transforma um pacote baixado em "embutido".
  if (entry.embedded) return rec.embedded === true && entry.resolved.startsWith('path:');
  return rec.integrity !== undefined && rec.integrity === entry.integrity;
}

/** O lock diz que o plugin é oficial ou revisado e a origem permite conferir (`path:` é sempre `local`). */
export function claimsCatalog(entry: TrustSubject): boolean {
  return (entry.trust === 'official' || entry.trust === 'reviewed') && entry.resolved.startsWith('https://') && !entry.embedded;
}

/** O catálogo tem este pacote, com o mesmo hash e o mesmo nível. */
export function catalogConfirms(index: CatalogIndex, id: string, entry: TrustSubject): boolean {
  if (!claimsCatalog(entry)) return false;
  const known = index.plugins.find((p) => p.id === id)?.versions.find((v) => v.version === entry.version);
  return !!known && known.integrity === entry.integrity && known.trust === entry.trust;
}
