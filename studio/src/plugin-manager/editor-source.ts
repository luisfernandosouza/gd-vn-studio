import { strFromU8 } from 'fflate';
import { effectiveEntry } from '../../../cli/src/plugins/trust';
import { joinPath } from '../project-manager/fs';
import { cacheGet } from './cache';
import type { PluginManagerIo } from './io';
import { readPackageFile, sriSha256 } from './package';
import { readLocalLock, readLock, type LockEntry } from './lock';

/** Onde o pacote guarda o código da Editor Extension, já compilado (Plugin SDK §3). */
export const EDITOR_ENTRY = 'editor/dist/index.js';

const fromZip = (bytes: Uint8Array): string | undefined => {
  const file = readPackageFile(bytes, EDITOR_ENTRY);
  return file ? strFromU8(file) : undefined;
};

async function fromFolder(io: PluginManagerIo, dir: string, namespace?: string): Promise<string | undefined> {
  const candidates = [joinPath(dir, EDITOR_ENTRY)];
  if (namespace) candidates.push(joinPath(dir, 'vn_plugins', namespace, EDITOR_ENTRY));
  const base = joinPath(dir, 'vn_plugins');
  if (!namespace && (await io.fs.exists(base))) {
    const dirs = (await io.fs.readDir(base)).filter((e) => e.isDir);
    if (dirs.length === 1) candidates.push(joinPath(base, dirs[0]!.name, EDITOR_ENTRY));
  }
  for (const c of candidates) if (await io.fs.exists(c)) return io.fs.readText(c);
  return undefined;
}

async function fromLock(io: PluginManagerIo, root: string, id: string, entry: LockEntry): Promise<string | undefined> {
  if (entry.resolved.startsWith('path:')) {
    const abs = joinPath(root, entry.resolved.slice(5));
    if (abs.endsWith('.vnplugin')) {
      // o pacote guardado só vale se for o que o lock (e a confirmação) fixou
      const data = await io.bytes.readBytes(abs);
      return (await sriSha256(data)) === entry.integrity ? fromZip(data) : undefined;
    }
    return fromFolder(io, abs, entry.embedded ? entry.namespace : undefined);
  }
  const bytes = await cacheGet(io, id, entry.version, entry.integrity);
  return bytes ? fromZip(bytes) : undefined;
}

/**
 * Código da Editor Extension (`editor/dist/index.js`) de um plugin instalado, de qualquer origem: pasta `path:`
 * (também a embutida), pacote `.vnplugin` e plugins de catálogo/GitHub pelo cache. `undefined` quando o plugin não traz
 * extensão de editor ou o pacote não está nesta máquina. Nunca lança: uma extensão que não carrega não derruba o Studio.
 */
export async function readEditorSource(io: PluginManagerIo, root: string, id: string, cfg: { source?: string } | undefined): Promise<string | undefined> {
  try {
    const entry = effectiveEntry((await readLock(io.fs, root)).plugins[id], (await readLocalLock(io.fs, root)).plugins[id]);
    if (entry) return await fromLock(io, root, id, entry);
    const source = String(cfg?.source ?? '');
    if (source.startsWith('path:') && !source.endsWith('.vnplugin')) return await fromFolder(io, joinPath(root, source.slice(5)));
    return undefined;
  } catch {
    return undefined;
  }
}
