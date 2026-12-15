import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { LogicalDocument } from '../document';
import { joinPath } from '../project-manager/fs';
import path from '../../../cli/src/validate/path';
import type { PluginManagerIo } from './io';
import { readLock, readLocalLock } from './lock';
import { loadInstalledManifest } from './manage';

/**
 * Manifesto (`plugin.json`) de um plugin do projeto, de qualquer origem (F2.2, #238): pasta `path:` (também a embutida,
 * `vn_plugins/<namespace>/plugin.json`), pacote `.vnplugin` e plugins de `catalog:`/`github:` pelo lock e pelo cache.
 * `undefined` quando o manifesto não está nesta máquina (pacote ainda não baixado, por exemplo).
 */
export async function readPluginManifest(io: PluginManagerIo, root: string, id: string, cfg: { source?: string } | undefined): Promise<PluginManifest | undefined> {
  const source = String(cfg?.source ?? '');
  try {
    if (source.startsWith('path:') && !source.endsWith('.vnplugin')) {
      const dir = path.resolve(root, source.slice(5));
      const direct = joinPath(dir, 'plugin.json');
      if (await io.fs.exists(direct)) return JSON.parse(await io.fs.readText(direct)) as PluginManifest;
      const base = joinPath(dir, 'vn_plugins');
      if (await io.fs.exists(base)) {
        const dirs = (await io.fs.readDir(base)).filter((e) => e.isDir);
        if (dirs.length === 1) return JSON.parse(await io.fs.readText(joinPath(base, dirs[0]!.name, 'plugin.json'))) as PluginManifest;
      }
      return undefined;
    }
    const entry = (await readLocalLock(io.fs, root)).plugins[id] ?? (await readLock(io.fs, root)).plugins[id];
    return entry ? await loadInstalledManifest(io, root, id, entry) : undefined;
  } catch {
    return undefined;
  }
}

/** Manifestos de todos os plugins do documento que têm um à mão, por id do plugin. */
export async function readPluginManifests(io: PluginManagerIo, root: string, doc: Pick<LogicalDocument, 'plugins'>): Promise<Map<string, PluginManifest>> {
  const out = new Map<string, PluginManifest>();
  for (const [id, cfg] of Object.entries(doc.plugins ?? {})) {
    const m = await readPluginManifest(io, root, id, cfg as { source?: string });
    if (m) out.set(id, m);
  }
  return out;
}
