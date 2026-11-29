/**
 * Onde estão os schemas e os presets das specs, no disco (CLI e testes em Node).
 *
 * Os schemas vêm de `docs/specs/schemas/` (fonte única, spec 09 §1). No pacote npm eles estão em
 * `cli/schemas/` e os presets em `cli/presets/`, gerados por `sync_generated_copies.py`.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDir, loadJson, withBackend } from './files.js';
import { nodeBackend } from './node-backend.js';
import type { J } from './py.js';
import { Schemas } from './schemas.js';

export interface SpecsPaths {
  schemas: string;
  presets: string;
}

/** Acha `schemas/` e `presets/`: `VNSTUDIO_SPECS`, o `docs/specs/` do monorepo, ou as cópias do pacote. */
export function findSpecs(specsDir?: string): SpecsPaths {
  const explicit = specsDir ?? process.env.VNSTUDIO_SPECS;
  if (explicit) return { schemas: path.join(explicit, 'schemas'), presets: path.join(explicit, 'presets') };
  const here = path.dirname(fileURLToPath(import.meta.url));
  // no monorepo: <raiz>/docs/specs; no pacote npm: <pacote>/schemas e <pacote>/presets (src|dist/validate → pacote)
  const exists = (p: string) => withBackend(nodeBackend, () => isDir(p));
  for (let dir = here, i = 0; i < 6; i++, dir = path.dirname(dir)) {
    const specs = path.join(dir, 'docs', 'specs');
    if (exists(path.join(specs, 'schemas'))) return { schemas: path.join(specs, 'schemas'), presets: path.join(specs, 'presets') };
  }
  const pkg = path.resolve(here, '..', '..');
  if (exists(path.join(pkg, 'schemas'))) return { schemas: path.join(pkg, 'schemas'), presets: path.join(pkg, 'presets') };
  throw new Error('não achei os schemas das specs (docs/specs/schemas/); use VNSTUDIO_SPECS=<pasta das specs>');
}

/** Lê os `*.schema.json` de uma pasta. */
export function readSchemaDocs(dir: string): Record<string, J> {
  const docs: Record<string, J> = {};
  withBackend(nodeBackend, () => {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.schema.json')).sort()) docs[f] = loadJson(path.join(dir, f));
  });
  return docs;
}

const CACHE = new Map<string, Schemas>();
/** Os schemas compilados ficam em cache por pasta: compilar todos leva centenas de milissegundos. */
export function schemasFor(paths: SpecsPaths): Schemas {
  let s = CACHE.get(paths.schemas);
  if (!s) CACHE.set(paths.schemas, (s = new Schemas(readSchemaDocs(paths.schemas))));
  return s;
}
