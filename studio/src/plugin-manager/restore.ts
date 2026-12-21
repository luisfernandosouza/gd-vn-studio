import { valid } from 'semver';
import type { CatalogIndex } from '../../../cli/src/plugins/catalog';
import type { LogicalDocument } from '../document';
import { cacheGet, cachePut } from './cache';
import { PluginInstallError } from './errors';
import type { PluginManagerIo } from './io';
import { readLocalLock, readLock, type LockEntry } from './lock';
import { sriSha256 } from './package';
import { pluginsChanged } from './revision';
import { checkIdentity, downloadPackage, loadOfficialCatalog, readManifest } from './sources';

/** O id vira nome de pasta no cache: só o formato do manifesto (plugin.schema.json), nunca um caminho. */
const ID_RE = /^[a-z][a-z0-9_-]{1,38}\.[a-z][a-z0-9_-]{1,63}$/;

const downloadable = (e: LockEntry | undefined): e is LockEntry & { integrity: string } =>
  !!e && !e.link && !e.embedded && !!e.integrity && e.resolved.startsWith('https://');

/** Pacotes de catálogo e GitHub que o lock fixa e esta máquina não tem (projeto clonado, cache limpo). */
export async function missingPackages(io: PluginManagerIo, root: string, doc: Pick<LogicalDocument, 'plugins'>): Promise<{ id: string; entry: LockEntry }[]> {
  const lock = await readLock(io.fs, root);
  const local = await readLocalLock(io.fs, root);
  const out: { id: string; entry: LockEntry }[] = [];
  for (const id of Object.keys(doc.plugins ?? {})) {
    const entry = local.plugins[id] ?? lock.plugins[id];
    if (downloadable(entry) && !(await cacheGet(io, id, entry.version, entry.integrity))) out.push({ id, entry });
  }
  return out;
}

/**
 * Baixa para o cache o pacote exato do lock (SDK §11.3): a versão e o `integrity` são os do lock, e nem ele nem
 * `plugins.json` mudam. O lock vem com o projeto, que pode ser de outra pessoa: se ele diz que o plugin é oficial ou
 * revisado (e por isso roda sem perguntar), o catálogo tem de confirmar aquele pacote.
 */
export async function restorePackage(io: PluginManagerIo, id: string, entry: LockEntry, catalog?: () => Promise<CatalogIndex>): Promise<Uint8Array> {
  if (!downloadable(entry) || !ID_RE.test(id) || !valid(entry.version)) {
    throw new PluginInstallError('invalid', `A entrada do plugin ${id} em plugin-lock.json não aponta para um pacote que dê para baixar.`, id);
  }
  if (entry.trust === 'official' || entry.trust === 'reviewed') {
    const index = await (catalog ?? (() => loadOfficialCatalog(io)))();
    const known = index.plugins.find((p) => p.id === id)?.versions.find((v) => v.version === entry.version);
    if (!known || known.integrity !== entry.integrity || known.trust !== entry.trust) {
      throw new PluginInstallError('integrity', `O projeto diz que ${id} ${entry.version} vem do catálogo, mas o catálogo não tem esse pacote. Nada foi baixado.`, id);
    }
  }
  const bytes = await downloadPackage(io, id, entry.resolved);
  if ((await sriSha256(bytes)) !== entry.integrity) {
    throw new PluginInstallError('integrity', `O arquivo baixado do plugin ${id} não é o que o projeto fixou em plugin-lock.json. Nada foi instalado.`, id);
  }
  checkIdentity(readManifest(bytes, `Plugin ${id}`), id, entry.version);
  await cachePut(io, id, entry.version, bytes);
  return bytes;
}

export interface RestoreResult {
  restored: string[];
  failed: { id: string; error: unknown }[];
}

/** Baixa tudo o que falta. Um plugin que falha não impede os outros. */
export async function restoreMissing(io: PluginManagerIo, root: string, doc: Pick<LogicalDocument, 'plugins'>): Promise<RestoreResult> {
  const result: RestoreResult = { restored: [], failed: [] };
  let index: Promise<CatalogIndex> | undefined;
  for (const { id, entry } of await missingPackages(io, root, doc)) {
    try {
      await restorePackage(io, id, entry, () => (index ??= loadOfficialCatalog(io)));
      result.restored.push(id);
    } catch (error) {
      result.failed.push({ id, error });
    }
  }
  if (result.restored.length) pluginsChanged();
  return result;
}
