/**
 * Plugins do projeto no Preview (PP §1.3, SDK §10.6): cada plugin ativo vira um `.pck` que o runtime monta em
 * `res://vn_plugins/<namespace>/`. Aqui se juntam os arquivos (de qualquer origem: pasta, pacote do projeto ou
 * cache) e se gera o pacote, só quando o conteúdo muda. O Godot que empacota é chamado pelo lado nativo.
 */
import { strFromU8, strToU8, unzipSync } from 'fflate';
import type { PluginInput } from '../../cli/src/bundle/input';
import { effectiveEntry } from '../../cli/src/plugins/trust';
import { PACKAGE_LIMITS, zipChecker } from '../../cli/src/plugins/zip-policy';
import type { LogicalDocument } from '../src/document';
import { cacheGet } from '../src/plugin-manager/cache';
import type { PluginManagerIo } from '../src/plugin-manager/io';
import { readLocalLock, readLock, type LockEntry } from '../src/plugin-manager/lock';
import { listInstalled } from '../src/plugin-manager/manage';
import { sriSha256 } from '../src/plugin-manager/package';
import { joinPath, listFilesRecursive } from '../src/project-manager/fs';
import packScript from './pack_plugin.gd?raw';
import { PREVIEW_DIR } from './urls';

export const PREVIEW_PLUGINS_DIR = `${PREVIEW_DIR}/plugins`;

export interface PreviewPlugin {
  id: string;
  namespace: string;
  /** Confirmado nesta máquina (SDK §4.3). Sem confirmação, o código não vai para o Preview. */
  trusted: boolean;
  input: PluginInput;
  /** Arquivos do plugin, por caminho relativo à pasta do `plugin.json`. */
  files: Map<string, Uint8Array>;
}

/** Gera `<PREVIEW_PLUGINS_DIR>/<name>.pck` a partir da cópia em `<PREVIEW_PLUGINS_DIR>/<name>/`. */
export type PackPlugin = (root: string, name: string, namespace: string) => Promise<void>;

/** O que o runtime não lê: extensão do editor, testes e caches. */
const SKIPPED = /^(editor|tests|node_modules|\.godot|\.git)\//;

async function folderFiles(io: PluginManagerIo, dir: string): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const rel of await listFilesRecursive(io.fs, dir)) {
    if (!SKIPPED.test(rel)) out.set(rel, await io.bytes.readBytes(joinPath(dir, rel)));
  }
  return out;
}

function zipFiles(bytes: Uint8Array): Map<string, Uint8Array> {
  const checker = zipChecker(PACKAGE_LIMITS, bytes.length);
  const entries = unzipSync(bytes, {
    filter: (f) => {
      checker.add(f.name, f.originalSize);
      return !f.name.endsWith('/') && !SKIPPED.test(f.name);
    },
  });
  return new Map(Object.entries(entries));
}

async function pluginFiles(io: PluginManagerIo, root: string, id: string, entry: LockEntry): Promise<Map<string, Uint8Array> | undefined> {
  if (entry.resolved.startsWith('path:')) {
    const abs = joinPath(root, entry.resolved.slice(5));
    if (abs.endsWith('.vnplugin')) {
      // o pacote guardado só vale se for o que o lock (e a confirmação) fixou
      const data = await io.bytes.readBytes(abs);
      return (await sriSha256(data)) === entry.integrity ? zipFiles(data) : undefined;
    }
    const nested = joinPath(abs, 'vn_plugins', entry.namespace);
    return folderFiles(io, (await io.fs.exists(nested)) ? nested : abs);
  }
  const bytes = await cacheGet(io, id, entry.version, entry.integrity);
  return bytes ? zipFiles(bytes) : undefined;
}

/** Os plugins ativos que estão nesta máquina. Um que não dá para ler fica de fora, e `skipped` diz qual. */
export async function collectPreviewPlugins(io: PluginManagerIo, root: string, plugins: LogicalDocument['plugins']): Promise<{ plugins: PreviewPlugin[]; skipped: string[] }> {
  const out: PreviewPlugin[] = [];
  const skipped: string[] = [];
  const lock = await readLock(io.fs, root);
  const local = await readLocalLock(io.fs, root);
  for (const p of await listInstalled(io, root, { plugins } as LogicalDocument)) {
    if (!p.enabled) continue;
    const entry = effectiveEntry(lock.plugins[p.id], local.plugins[p.id]);
    const files = entry ? await pluginFiles(io, root, p.id, entry).catch(() => undefined) : undefined;
    const manifest = files?.get('plugin.json');
    if (!files || !manifest) {
      skipped.push(p.id);
      continue;
    }
    const license = files.get('LICENSE');
    out.push({
      id: p.id,
      namespace: entry!.namespace,
      trusted: p.trusted,
      files,
      input: {
        manifest: JSON.parse(strFromU8(manifest)) as unknown as PluginInput['manifest'],
        ...(license ? { license: strFromU8(license).replace(/\r\n?/g, '\n') } : {}),
      },
    });
  }
  return { plugins: out, skipped };
}

async function contentHash(files: Map<string, Uint8Array>): Promise<string> {
  const parts: string[] = [packScript];
  for (const name of [...files.keys()].sort()) parts.push(name, await sriSha256(files.get(name)!));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(strToU8(parts.join('\n')))));
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Gera o que falta e devolve, por namespace, o nome do arquivo `.pck` em `PREVIEW_PLUGINS_DIR`. O nome leva o hash
 * do conteúdo: o runtime lê direto do pacote montado, e sobrescrever um em uso corromperia o que falta ler.
 */
export async function buildPluginPacks(io: PluginManagerIo, root: string, plugins: PreviewPlugin[], pack: PackPlugin): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const dir = joinPath(root, PREVIEW_PLUGINS_DIR);
  for (const p of plugins) {
    if (!p.trusted) continue;
    const name = `${p.namespace}-${await contentHash(p.files)}`;
    if (!(await io.fs.exists(joinPath(dir, `${name}.pck`)))) {
      await io.fs.writeText(joinPath(dir, 'pack_plugin.gd'), packScript);
      for (const [rel, bytes] of p.files) {
        const path = joinPath(dir, name, 'vn_plugins', p.namespace, rel);
        await io.bytes.writeBytes(path, bytes);
      }
      await pack(root, name, p.namespace);
    }
    out[p.namespace] = `${name}.pck`;
  }
  return out;
}
