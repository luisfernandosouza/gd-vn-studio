import { fetchCatalog, OFFICIAL_CATALOG_URL } from '../../../cli/src/plugins/catalog';
import { catalogConfirms, claimsCatalog, isConfirmed, parseTrustFile, TRUST_FILE, type TrustFile } from '../../../cli/src/plugins/trust';
import { joinPath } from '../project-manager/fs';
import { formatJson } from '../project-manager/json';
import type { PluginManagerIo } from './io';
import type { LockEntry } from './lock';

/**
 * Confiança por máquina (Plugin SDK §4.3, spec 09 §3.2). A regra é a de `cli/src/plugins/trust.ts`, a mesma
 * que o build aplica: aqui só ficam a leitura e a gravação no Studio.
 */
export { TRUST_FILE };

export const LOCAL_WARNING = 'Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo.';

/** `~/.vnstudio/machine-id`, ao lado do cache de pacotes. */
export const machineIdFile = (io: PluginManagerIo): string => `${io.cacheRoot.replace(/[\\/]cache[\\/]plugins$/, '')}/machine-id`;

async function machineId(io: PluginManagerIo): Promise<string> {
  const file = machineIdFile(io);
  if (await io.fs.exists(file)) {
    const found = (await io.fs.readText(file)).trim();
    if (found) return found;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  await io.fs.writeText(file, `${id}\n`);
  return id;
}

async function read(io: PluginManagerIo, root: string): Promise<TrustFile> {
  const file = joinPath(root, TRUST_FILE);
  return parseTrustFile((await io.fs.exists(file)) ? await io.fs.readText(file) : undefined);
}

/**
 * Pode executar? Só o que esta máquina confirmou (mesmo `integrity`; o embutido vale por id). O que o lock
 * diz ser oficial é conferido no catálogo uma vez, e a conferência fica registrada; sem resposta do catálogo,
 * não executa.
 */
export async function isTrusted(io: PluginManagerIo, root: string, id: string, entry: LockEntry): Promise<boolean> {
  if (isConfirmed(await read(io, root), await machineId(io), id, entry)) return true;
  if (!claimsCatalog(entry)) return false;
  try {
    const index = await fetchCatalog(io.http, io.catalogUrl ?? OFFICIAL_CATALOG_URL);
    if (!catalogConfirms(index, id, entry)) return false;
  } catch {
    return false;
  }
  await confirmTrust(io, root, id, entry);
  return true;
}

export async function confirmTrust(io: PluginManagerIo, root: string, id: string, entry: LockEntry): Promise<void> {
  const file = await read(io, root);
  const at = (io.now ?? (() => new Date().toISOString()))();
  file.confirmed[id] = {
    version: entry.version,
    ...(entry.integrity ? { integrity: entry.integrity } : {}),
    ...(entry.embedded ? { embedded: true } : {}),
    ...(entry.link ? { linked: entry.resolved } : {}),
    machine: await machineId(io),
    at,
  };
  await io.fs.writeText(joinPath(root, TRUST_FILE), formatJson(file));
}

export async function revokeTrust(io: PluginManagerIo, root: string, id: string): Promise<void> {
  const file = await read(io, root);
  if (!(id in file.confirmed)) return;
  delete file.confirmed[id];
  await io.fs.writeText(joinPath(root, TRUST_FILE), formatJson(file));
}
