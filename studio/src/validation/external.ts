import path from '../../../cli/src/validate/path';
import type { LogicalDocument } from '../document';
import { joinPath, listFilesRecursive, type ProjectFs } from '../project-manager/fs';
import { normalizeRoot } from './files';

type Json = Record<string, unknown>;

/** Arquivos de plugin que o validador lê: manifesto, código e cenas (P011, P012, W009, W016). */
const PLUGIN_TEXT = /\.(json|gd|tscn|tres)$|(^|\/)LICENSE$/;

/**
 * O que o validador lê e o documento lógico não guarda: `plugin-lock.json`, o lock local e as pastas
 * dos plugins de origem `path:` (só os textos que ele usa). Chaves são caminhos absolutos. Um pacote
 * `.vnplugin` entra vazio: o validador só confere que o arquivo existe (P021).
 */
export async function readExternalFiles(fs: ProjectFs, rootIn: string, doc: Pick<LogicalDocument, 'plugins'>): Promise<Map<string, string>> {
  const root = normalizeRoot(rootIn);
  const out = new Map<string, string>();
  const take = async (abs: string): Promise<void> => {
    try {
      out.set(abs, await fs.readText(abs));
    } catch {
      // arquivo que sumiu entre a listagem e a leitura: o validador o trata como ausente
    }
  };
  for (const lock of ['plugin-lock.json', '.vnstudio/plugin-lock.local.json']) {
    const abs = joinPath(root, lock);
    if (await fs.exists(abs)) await take(abs);
  }
  for (const cfg of Object.values(doc.plugins)) {
    const source = String((cfg as Json | undefined)?.source ?? '');
    if (!source.startsWith('path:')) continue;
    const target = path.resolve(root, source.slice('path:'.length));
    if (!(await fs.exists(target))) continue;
    if (target.endsWith('.vnplugin')) {
      out.set(target, '');
      continue;
    }
    for (const rel of await listFilesRecursive(fs, target)) {
      if (PLUGIN_TEXT.test(rel)) await take(`${target}/${rel}`);
    }
  }
  return out;
}
