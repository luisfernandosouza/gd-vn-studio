/**
 * Schemas e presets das specs que vêm no Studio (spec 09 §1.2): lidos de `docs/specs/` no build, sem cópia
 * à mão. Carregados sob demanda para não pesar na abertura da janela.
 */
import { Schemas } from '../../../cli/src/validate/schemas';

const schemaFiles = import.meta.glob<unknown>('../../../docs/specs/schemas/*.schema.json', { import: 'default' });
const presetFiles = import.meta.glob<unknown>('../../../docs/specs/presets/*/{ui/*.json,locales/en.json}', { import: 'default' });

/** Pasta virtual dos presets nos arquivos que o validador lê. */
export const PRESETS_DIR = '/vn-specs/presets';

export interface ValidatorSpecs {
  schemas: Schemas;
  /** `PRESETS_DIR/<preset>/ui/<tela>.json` e `.../locales/en.json`, em texto. */
  presetFiles: Map<string, string>;
}

let loading: Promise<ValidatorSpecs> | null = null;

export function loadValidatorSpecs(): Promise<ValidatorSpecs> {
  loading ??= (async () => {
    const docs: Record<string, never> = {};
    await Promise.all(
      Object.entries(schemaFiles).map(async ([path, load]) => {
        docs[path.slice(path.lastIndexOf('/') + 1)] = (await load()) as never;
      }),
    );
    const presets = new Map<string, string>();
    await Promise.all(
      Object.entries(presetFiles).map(async ([path, load]) => {
        const rel = path.slice(path.indexOf('/presets/') + '/presets/'.length);
        presets.set(`${PRESETS_DIR}/${rel}`, JSON.stringify(await load()));
      }),
    );
    return { schemas: new Schemas(docs), presetFiles: presets };
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}
