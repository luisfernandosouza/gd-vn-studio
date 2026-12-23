import type { PluginManifest } from '@vnstudio/plugin-schema';
import { strFromU8 } from 'fflate';
import type { DocumentStore, LogicalDocument, Operation } from '../document';
import { joinPath } from '../project-manager/fs';
import { slugify } from '../project-manager/ids';
import { cacheGet } from './cache';
import { PluginInstallError } from './errors';
import type { PluginManagerIo } from './io';
import { readLock, readLocalLock, updateLock, type LockEntry } from './lock';
import { LFS_SUGGESTION_BYTES, readPackageFile } from './package';
import { effectiveEntry } from '../../../cli/src/plugins/trust';
import { confirmTrust, isTrusted, revokeTrust } from './trust';
import { pluginsChanged } from './revision';
import { restorePackage } from './restore';
import { vendorPathFor } from './sources';
import { lab } from '../document/label';

const ptr = (id: string): string => `/plugins/${id.replace(/~/g, '~0').replace(/\//g, '~1')}`;

export interface InstalledPlugin {
  id: string;
  name: string;
  version: string;
  namespace: string;
  /** Origem de `plugins.json`. */
  source: string;
  enabled: boolean;
  trust: 'official' | 'reviewed' | 'local';
  /** Pode executar nesta máquina (plugin `local` precisa da confirmação, §4.3). */
  trusted: boolean;
  embedded: boolean;
  /** Pacote guardado em `vendor/plugins/`. */
  vendored: boolean;
  /** Vínculo de desenvolvimento (SDK §12.3): "Em desenvolvimento", com o caminho da pasta. */
  linkedPath?: string;
  /** Lock e `plugins.json` não batem. */
  missingFromLock: boolean;
  /** O lock fixa um pacote de catálogo ou GitHub que não está no cache desta máquina (#388). */
  missingPackage: boolean;
}

/** Lê o `plugin.json` de um plugin instalado, pelo lugar onde o pacote está (cache, `vendor/` ou pasta). */
export async function loadInstalledManifest(io: PluginManagerIo, root: string, id: string, entry: LockEntry): Promise<PluginManifest | undefined> {
  try {
    if (entry.resolved.startsWith('path:')) {
      const rel = entry.resolved.slice(5);
      const abs = joinPath(root, rel);
      if (entry.embedded) {
        const direct = joinPath(abs, 'vn_plugins', entry.namespace, 'plugin.json');
        return JSON.parse(await io.fs.readText(await io.fs.exists(direct) ? direct : joinPath(abs, 'plugin.json'))) as PluginManifest;
      }
      return manifestOf(await io.bytes.readBytes(abs));
    }
    const bytes = await cacheGet(io, id, entry.version, entry.integrity);
    return bytes ? manifestOf(bytes) : undefined;
  } catch {
    return undefined;
  }
}

const manifestOf = (bytes: Uint8Array): PluginManifest =>
  JSON.parse(strFromU8(readPackageFile(bytes, 'plugin.json')!)) as PluginManifest;

/** A lista do Plugin Manager: `plugins.json` + lock + confiança desta máquina + vínculos de desenvolvimento. */
export async function listInstalled(io: PluginManagerIo, root: string, doc: LogicalDocument): Promise<InstalledPlugin[]> {
  const lock = await readLock(io.fs, root);
  const local = await readLocalLock(io.fs, root);
  const out: InstalledPlugin[] = [];
  for (const [id, cfg] of Object.entries(doc.plugins) as [string, { source: string; enabled?: boolean }][]) {
    const entry = effectiveEntry(lock.plugins[id], local.plugins[id]);
    if (!entry) {
      out.push({ id, name: id, version: '', namespace: '', source: cfg.source, enabled: cfg.enabled ?? true, trust: 'local', trusted: false, embedded: false, vendored: false, missingFromLock: true, missingPackage: false });
      continue;
    }
    const manifest = await loadInstalledManifest(io, root, id, entry);
    out.push({
      id,
      name: typeof manifest?.name === 'string' ? manifest.name : id,
      version: entry.version,
      namespace: entry.namespace,
      source: cfg.source,
      enabled: cfg.enabled ?? true,
      // pasta ou pacote do projeto nunca é oficial nem revisado (SDK §4.3)
      trust: entry.resolved.startsWith('path:') ? 'local' : (entry.trust ?? 'local'),
      trusted: await isTrusted(io, root, id, entry),
      embedded: !!entry.embedded,
      vendored: cfg.source.startsWith('path:') && !entry.embedded && !entry.link,
      ...(entry.link ? { linkedPath: entry.resolved.replace(/^path:/, '') } : {}),
      missingFromLock: false,
      missingPackage: !manifest && entry.resolved.startsWith('https://'),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** "Confirmo que este plugin pode rodar nesta máquina" (SDK §4.3). */
export async function trustPlugin(io: PluginManagerIo, root: string, id: string): Promise<void> {
  const entry = effectiveEntry((await readLock(io.fs, root)).plugins[id], (await readLocalLock(io.fs, root)).plugins[id]);
  if (!entry) throw new PluginInstallError('not-found', `O plugin ${id} não está no lock do projeto.`, id);
  await confirmTrust(io, root, id, entry);
  pluginsChanged();
}

/**
 * Ativa ou desativa (PLG-10). O dono do estado é `plugins.json`; o lock só recebe a cópia. Recusa o que
 * deixaria um plugin ativo sem um de que precisa.
 */
export async function setPluginEnabled(store: DocumentStore, io: PluginManagerIo, root: string, id: string, enabled: boolean): Promise<void> {
  const plugins = store.getState().doc.plugins as Record<string, { enabled?: boolean }>;
  if (!plugins[id]) throw new PluginInstallError('not-found', `O plugin ${id} não está instalado neste projeto.`, id);
  const off = (other: string): boolean => plugins[other]?.enabled === false;
  if (enabled) {
    const missing = Object.keys((await readLock(io.fs, root)).plugins[id]?.dependencies ?? {}).filter(off);
    if (missing.length) throw new PluginInstallError('invalid', `Ative antes ${missing.join(', ')}, de que ${id} precisa.`, id);
  } else {
    const dependents = (await dependentsOf(io, root, id)).filter((other) => !off(other));
    if (dependents.length) throw new PluginInstallError('invalid', `Os plugins ${dependents.join(', ')} precisam de ${id}. Desative esses primeiro.`, id);
  }
  store.applyEdit([{ op: 'add', path: `${ptr(id)}/enabled`, value: enabled }], { label: lab(enabled ? 'plugin_enable' : 'plugin_disable', { id }), autoTest: true });
  await updateLock(io.fs, root, (entries) => {
    if (entries[id]) entries[id] = { ...entries[id], enabled };
  });
  await store.flush();
  pluginsChanged();
}

export interface VendorResult {
  path: string;
  bytes: number;
  /** Pacotes com mais de 10 MB disparam a sugestão de Git LFS (spec 09 §3.3). */
  suggestLfs: boolean;
}

/**
 * "Guardar no projeto" (spec 09 §3.3): copia o `.vnplugin` do cache para `vendor/plugins/<id>-<versão>.vnplugin`
 * e troca a `source` para `path:`. O `integrity` não muda; a origem passa a valer `trust: local`.
 */
export async function storeInProject(store: DocumentStore, io: PluginManagerIo, root: string, id: string): Promise<VendorResult> {
  const entry = (await readLock(io.fs, root)).plugins[id];
  const cfg = store.getState().doc.plugins[id] as { source?: string } | undefined;
  if (!entry || !cfg) throw new PluginInstallError('not-found', `O plugin ${id} não está instalado neste projeto.`, id);
  if (entry.embedded || entry.link || entry.resolved.startsWith('path:')) {
    throw new PluginInstallError('invalid', `O plugin ${id} já está dentro do projeto.`, id);
  }
  const bytes = (await cacheGet(io, id, entry.version, entry.integrity)) ?? (await restorePackage(io, id, entry));
  const path = vendorPathFor(id, entry.version);
  await io.bytes.writeBytes(joinPath(root, path), bytes);
  store.applyEdit([{ op: 'replace', path: `${ptr(id)}/source`, value: `path:${path}` }], { label: lab('plugin_store', { id }), autoTest: true });
  await updateLock(io.fs, root, (plugins) => {
    plugins[id] = { ...entry, resolved: `path:${path}`, trust: 'local' };
  });
  await store.flush();
  pluginsChanged();
  return { path, bytes: bytes.length, suggestLfs: bytes.length > LFS_SUGGESTION_BYTES };
}

export interface PluginUsage {
  /** Onde a variável do plugin é usada (cena, tela, capítulo...). */
  where: string;
  variable: string;
}

/** Usos das variáveis `plugin.<namespace>.*` no conteúdo, para listar antes de remover (Req §5). */
export function pluginUsages(doc: LogicalDocument, namespace: string): PluginUsage[] {
  const re = new RegExp(`plugin\\.${namespace.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.[a-z0-9_]+`, 'g');
  const out: PluginUsage[] = [];
  const scan = (label: string, value: unknown): void => {
    const text = JSON.stringify(value);
    for (const v of new Set(text.match(re) ?? [])) out.push({ where: label, variable: v });
  };
  for (const kind of ['chapters', 'scenes', 'ui', 'sets', 'characters'] as const) {
    for (const e of Object.values(doc[kind])) scan(String((e as { title?: unknown; name?: unknown }).title ?? (e as { name?: unknown }).name ?? (e as { id?: unknown }).id ?? kind), e);
  }
  scan('as configurações do jogo', doc.project);
  return out;
}

/** Plugins do projeto que dependem de `id` (não dá para removê-lo sem remover ou atualizar estes). */
export async function dependentsOf(io: PluginManagerIo, root: string, id: string): Promise<string[]> {
  const lock = await readLock(io.fs, root);
  return Object.entries(lock.plugins)
    .filter(([other, e]) => other !== id && id in (e.dependencies ?? {}))
    .map(([other]) => other)
    .sort();
}

/**
 * Remove o plugin do projeto (`plugins.json`, lock e confiança). Os usos das variáveis dele ficam para o
 * autor decidir: quem chama lista `pluginUsages` e confirma antes (R005 passa a avisar onde sobrou).
 * O pacote guardado em `vendor/plugins/` é apagado; a pasta de um plugin embutido nunca é apagada.
 */
export async function removePlugin(store: DocumentStore, io: PluginManagerIo, root: string, id: string): Promise<void> {
  const dependents = await dependentsOf(io, root, id);
  if (dependents.length) {
    throw new PluginInstallError('invalid', `Os plugins ${dependents.join(', ')} precisam de ${id}. Remova ou atualize esses primeiro.`, id);
  }
  const entry = (await readLock(io.fs, root)).plugins[id];
  const ops: Operation[] = [{ op: 'remove', path: ptr(id) }];
  store.applyEdit(ops, { label: lab('plugin_remove', { id }), autoTest: true });
  await updateLock(io.fs, root, (plugins) => {
    delete plugins[id];
  });
  await revokeTrust(io, root, id);
  if (entry && !entry.embedded && !entry.link && entry.resolved.startsWith('path:')) {
    await io.fs.removeFile(joinPath(root, entry.resolved.slice(5)));
  }
  await store.flush();
  pluginsChanged();
}

/** `<id do jogo>.<nome>`, como recomenda a spec 09 §3.2. */
export const embeddedIdFor = (doc: LogicalDocument, name: string): string => {
  let publisher = slugify(String((doc.project as { title?: unknown }).title ?? ''), 'meu_jogo').slice(0, 38).replace(/_+$/, '');
  if (publisher.length < 2) publisher = 'meu_jogo';
  return `${publisher}.${name}`;
};
