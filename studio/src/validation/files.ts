import { planSave, type DiskState, type LogicalDocument } from '../document';
import { joinPath } from '../project-manager/fs';

/** O que é cada arquivo de entidade do projeto. */
export type EntityKind = 'characters' | 'chapters' | 'scenes' | 'ui' | 'sets';

export interface FileIndex {
  /** Caminho relativo à raiz → entidade que o arquivo guarda. */
  byPath: Map<string, { kind: EntityKind; id: string }>;
}

const emptyDisk = (): DiskState => ({ entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() });

/** `C:\Users\x` e `C:/Users/x` viram a mesma raiz, com `/`. */
export const normalizeRoot = (root: string): string => joinPath(root);

/**
 * Os arquivos do projeto como o disco os teria, a partir do documento em memória (o validador lê arquivos,
 * mas o autor ainda pode não ter gravado, e a validação não pode esperar a gravação). Usa o mesmo plano
 * de gravação do autosave com um disco vazio, então os nomes de arquivo são os que uma gravação geraria.
 *
 * `external` traz o que o documento lógico não guarda (`plugin-lock.json`, pastas de plugins), por caminho
 * absoluto, e `presets` os presets do Studio.
 */
export function buildProjectFiles(
  doc: LogicalDocument,
  root: string,
  external: ReadonlyMap<string, string>,
  presets: ReadonlyMap<string, string>,
): { files: Map<string, string>; index: FileIndex } {
  const base = normalizeRoot(root);
  const disk = emptyDisk();
  const plan = planSave(doc, disk);
  const files = new Map<string, string>([...presets, ...external]);
  for (const [rel, text] of plan.writes) files.set(`${base}/${rel}`, text);
  const index: FileIndex = { byPath: new Map() };
  for (const [key, rel] of disk.entityFiles) {
    const slash = key.indexOf('/');
    index.byPath.set(rel, { kind: key.slice(0, slash) as EntityKind, id: key.slice(slash + 1) });
  }
  return { files, index };
}

/** Onde o Studio põe, só em memória, o manifesto de plugins que não são pasta (pacote, catálogo, GitHub). */
export const MANIFEST_DIR = '.vnstudio/manifests';

/** Pastas com manifesto trazido de fora, a passar ao validador como `pluginDirs`. */
export function manifestDirs(root: string, external: ReadonlyMap<string, string>): string[] {
  const prefix = `${normalizeRoot(root)}/${MANIFEST_DIR}/`;
  return [...external.keys()].filter((k) => k.startsWith(prefix) && k.endsWith('/plugin.json')).map((k) => k.slice(0, -'/plugin.json'.length));
}
