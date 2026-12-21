import { maxSatisfying, satisfies, valid, validRange } from 'semver';
import { fetchCatalog, installableVersions, OFFICIAL_CATALOG_URL, type CatalogIndex } from '../../../cli/src/plugins/catalog';
import { NetworkError } from '../../../cli/src/plugins/errors';
import { downloadReleaseAsset, GithubAccessError, listReleases } from '../../../cli/src/plugins/github';
import type { PluginManifest } from '@vnstudio/plugin-schema';
import { cacheGet, cachePut } from './cache';
import { PluginInstallError, TOKEN_HELP } from './errors';
import type { PluginManagerIo } from './io';
import { PackageError, readPackageManifest, sriSha256 } from './package';

/** O que o autor escolhe instalar (spec 09 §3.1; no v1 o catálogo é só o índice oficial, decisão D11). */
export type InstallSource =
  | { kind: 'catalog'; id: string; range?: string }
  | { kind: 'github'; owner: string; repo: string; version?: string }
  /** Um `.vnplugin` no disco do autor; vira pacote guardado em `vendor/plugins/`. */
  | { kind: 'file'; path: string };

/** Um pacote já baixado, conferido e lido, pronto para ser instalado. */
export interface PreparedPlugin {
  id: string;
  version: string;
  manifest: PluginManifest;
  bytes: Uint8Array;
  integrity: string;
  /** `source` de `plugins.json`. */
  source: string;
  /** `resolved` do lock: URL da Release ou `path:`. */
  resolved: string;
  trust: 'official' | 'reviewed' | 'local';
  /** Só para `file`: onde o pacote será copiado dentro do projeto. */
  vendorPath?: string;
}

export const vendorPathFor = (id: string, version: string): string => `vendor/plugins/${id}-${version}.vnplugin`;

async function network<T>(what: string, repo: string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof GithubAccessError) throw new PluginInstallError('token-required', TOKEN_HELP(err.repo));
    if (err instanceof NetworkError) {
      throw new PluginInstallError('network', `Não foi possível baixar ${what}${repo ? ` de ${repo}` : ''}. Verifique a internet e tente de novo.`);
    }
    throw err;
  }
}

export function readManifest(bytes: Uint8Array, what: string): PluginManifest {
  try {
    return readPackageManifest(bytes);
  } catch (err) {
    if (err instanceof PackageError) throw new PluginInstallError('bad-package', `${what}: ${err.message}`);
    throw err;
  }
}

/** Baixa o arquivo de um pacote, com o token do GitHub se houver. Quem chama confere o hash. */
export async function downloadPackage(io: PluginManagerIo, id: string, url: string): Promise<Uint8Array> {
  const token = await io.githubToken();
  return network(`o plugin ${id}`, undefined, () => downloadReleaseAsset(io.http, url, token));
}

/** Índice oficial (a lista do catálogo no Plugin Manager). Sem internet, `PluginInstallError('network')`. */
export function loadOfficialCatalog(io: PluginManagerIo): Promise<CatalogIndex> {
  return network('o catálogo de plugins', undefined, () => fetchCatalog(io.http, io.catalogUrl ?? OFFICIAL_CATALOG_URL));
}

export async function prepareFromCatalog(io: PluginManagerIo, id: string, range = '*', index?: CatalogIndex): Promise<PreparedPlugin> {
  if (!validRange(range)) throw new PluginInstallError('invalid', `A faixa de versão "${range}" do plugin ${id} não é válida.`, id);
  const catalog = index ?? (await loadOfficialCatalog(io));
  const entry = catalog.plugins.find((p) => p.id === id);
  if (!entry) throw new PluginInstallError('not-found', `O plugin ${id} não está no catálogo oficial.`, id);
  const ok = installableVersions(entry).filter((v) => satisfies(v.version, range));
  const best = maxSatisfying(ok.map((v) => v.version), '*');
  const chosen = ok.find((v) => v.version === best);
  if (!chosen) {
    const revoked = entry.versions.find((v) => v.revoked && satisfies(v.version, range));
    throw new PluginInstallError(
      'not-found',
      revoked ? `A versão ${revoked.version} do plugin ${id} foi retirada: ${revoked.revoked?.reason ?? 'sem motivo informado'}.` : `Nenhuma versão publicada do plugin ${id} atende a ${range}.`,
      id,
    );
  }
  let bytes = await cacheGet(io, id, chosen.version, chosen.integrity);
  if (!bytes) {
    bytes = await downloadPackage(io, id, chosen.url);
    if ((await sriSha256(bytes)) !== chosen.integrity) {
      throw new PluginInstallError('integrity', `O arquivo baixado do plugin ${id} não é o que o catálogo publicou. Nada foi instalado.`, id);
    }
    await cachePut(io, id, chosen.version, bytes);
  }
  const manifest = readManifest(bytes, `Plugin ${id}`);
  checkIdentity(manifest, id, chosen.version);
  return { id, version: chosen.version, manifest, bytes, integrity: chosen.integrity, source: 'catalog:official', resolved: chosen.url, trust: chosen.trust };
}

export async function prepareFromGithub(io: PluginManagerIo, owner: string, repo: string, version?: string): Promise<PreparedPlugin> {
  const full = `${owner}/${repo}`;
  const token = await io.githubToken();
  const releases = await network('a lista de versões', full, () => listReleases(io.http, owner, repo, '', token));
  const wanted = version ? releases.filter((r) => r.version === version) : releases;
  const best = maxSatisfying(wanted.map((r) => r.version), '*');
  const rel = wanted.find((r) => r.version === best);
  if (!rel) throw new PluginInstallError('not-found', `${full} não tem nenhuma Release com um arquivo .vnplugin${version ? ` na versão ${version}` : ''}.`);
  const bytes = await network('o plugin', full, () => downloadReleaseAsset(io.http, rel.asset.downloadUrl, token));
  const manifest = readManifest(bytes, full);
  checkIdentity(manifest, manifest.id, rel.version);
  const integrity = await sriSha256(bytes);
  await cachePut(io, manifest.id, rel.version, bytes);
  return { id: manifest.id, version: rel.version, manifest, bytes, integrity, source: `github:${full}`, resolved: rel.asset.downloadUrl, trust: 'local' };
}

export async function prepareFromFile(io: PluginManagerIo, path: string): Promise<PreparedPlugin> {
  let bytes: Uint8Array;
  try {
    bytes = await io.bytes.readBytes(path);
  } catch {
    throw new PluginInstallError('not-found', `Não consegui abrir o arquivo ${path}.`);
  }
  const manifest = readManifest(bytes, path);
  if (!valid(manifest.version)) throw new PluginInstallError('bad-package', `O plugin ${manifest.id} tem a versão "${manifest.version}", que não é válida.`, manifest.id);
  const vendorPath = vendorPathFor(manifest.id, manifest.version);
  return {
    id: manifest.id,
    version: manifest.version,
    manifest,
    bytes,
    integrity: await sriSha256(bytes),
    source: `path:${vendorPath}`,
    resolved: `path:${vendorPath}`,
    trust: 'local',
    vendorPath,
  };
}

export function checkIdentity(manifest: PluginManifest, id: string, version: string): void {
  if (manifest.id !== id || manifest.version !== version) {
    throw new PluginInstallError('bad-package', `O pacote do plugin ${id} ${version} traz outro plugin (${manifest.id} ${manifest.version}).`, id);
  }
}

export function prepareSource(io: PluginManagerIo, src: InstallSource): Promise<PreparedPlugin> {
  if (src.kind === 'catalog') return prepareFromCatalog(io, src.id, src.range);
  if (src.kind === 'github') return prepareFromGithub(io, src.owner, src.repo, src.version);
  return prepareFromFile(io, src.path);
}
