import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { PluginManifest } from '@vnstudio/plugin-schema';

export interface PluginProject {
  /** Projeto Godot de desenvolvimento (a pasta com `vn_plugins/`). */
  root: string;
  /** `vn_plugins/<namespace>/`: a pasta que vira o `.vnplugin`. */
  pluginDir: string;
  manifest: PluginManifest;
}

/**
 * Acha o plugin do diretório: a própria pasta de `plugin.json`, o projeto de desenvolvimento com um único
 * `vn_plugins/<namespace>/plugin.json`, ou a pasta do plugin dentro de `vn_plugins/` (subindo um nível).
 */
export async function findPluginProject(dir: string): Promise<PluginProject> {
  const abs = resolve(dir);
  const isFile = (p: string) => stat(p).then((s) => s.isFile()).catch(() => false);
  if (await isFile(join(abs, 'plugin.json'))) {
    return { root: resolve(abs, '..', '..'), pluginDir: abs, manifest: await readManifest(abs) };
  }
  const base = join(abs, 'vn_plugins');
  const found: string[] = [];
  for (const d of await readdir(base, { withFileTypes: true }).catch(() => [])) {
    if (d.isDirectory() && (await isFile(join(base, d.name, 'plugin.json')))) found.push(join(base, d.name));
  }
  if (found.length !== 1) {
    throw new Error(
      found.length === 0
        ? `${abs} não é um projeto de plugin (não achei vn_plugins/<namespace>/plugin.json)`
        : `${abs} tem ${found.length} plugins em vn_plugins/; use --dir apontando para um projeto com um só`,
    );
  }
  return { root: abs, pluginDir: found[0]!, manifest: await readManifest(found[0]!) };
}

async function readManifest(pluginDir: string): Promise<PluginManifest> {
  try {
    return JSON.parse(await readFile(join(pluginDir, 'plugin.json'), 'utf8')) as PluginManifest;
  } catch (err) {
    throw new Error(`plugin.json de ${pluginDir} não é um JSON válido: ${(err as Error).message}`);
  }
}

export async function pathExists(p: string): Promise<boolean> {
  return stat(p).then(() => true, () => false);
}
