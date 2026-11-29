import type { PluginLock } from '@vnstudio/plugin-schema';
import { joinPath, type ProjectFs } from '../project-manager/fs';
import { formatJson } from '../project-manager/json';
import { EDITOR_DIR, ROOT_FILES } from '../project-manager/layout';

export type LockEntry = PluginLock['plugins'][string];
export const LOCAL_LOCK_FILE = `${EDITOR_DIR}/plugin-lock.local.json`;

const empty = (): PluginLock => ({ lock_version: 1, plugins: {} });

async function readJson<T>(fs: ProjectFs, path: string, fallback: T): Promise<T> {
  if (!(await fs.exists(path))) return fallback;
  try {
    return JSON.parse(await fs.readText(path)) as T;
  } catch {
    return fallback;
  }
}

export const readLock = (fs: ProjectFs, root: string): Promise<PluginLock & { $schema?: string }> =>
  readJson(fs, joinPath(root, ROOT_FILES.pluginLock), empty());

/** Vínculos de desenvolvimento (SDK §12.3): ficam fora do Git, só nesta máquina. */
export const readLocalLock = (fs: ProjectFs, root: string): Promise<PluginLock> => readJson(fs, joinPath(root, LOCAL_LOCK_FILE), empty());

/** Grava `plugin-lock.json` com os plugins em ordem de id, como o Dependency Resolver. */
export async function writeLock(fs: ProjectFs, root: string, lock: PluginLock & { $schema?: string }): Promise<void> {
  const plugins = Object.fromEntries(Object.entries(lock.plugins).sort(([a], [b]) => a.localeCompare(b)));
  await fs.writeText(joinPath(root, ROOT_FILES.pluginLock), formatJson({ ...lock, plugins }));
}

/** Acrescenta ou troca entradas do lock, sem tocar nas outras. */
export async function updateLock(fs: ProjectFs, root: string, change: (plugins: PluginLock['plugins']) => void): Promise<void> {
  const lock = await readLock(fs, root);
  change(lock.plugins);
  await writeLock(fs, root, lock);
}
