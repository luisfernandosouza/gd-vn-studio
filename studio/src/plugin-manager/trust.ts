import { joinPath, type ProjectFs } from '../project-manager/fs';
import { formatJson } from '../project-manager/json';
import { EDITOR_DIR } from '../project-manager/layout';
import type { LockEntry } from './lock';

/**
 * Confiança por máquina (Plugin SDK §4.3, spec 09 §3.2). Plugin `local` instala, mas só executa depois que
 * o usuário confirma, por projeto e por máquina. A confirmação fica em `.vnstudio/`, que não vai para o Git:
 * um repositório clonado de terceiros nunca executa código sem o aviso.
 */
export const TRUST_FILE = `${EDITOR_DIR}/plugin-trust.json`;

export const LOCAL_WARNING = 'Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo.';

interface TrustFile {
  trust_version: 1;
  confirmed: Record<string, { version: string; integrity?: string; embedded?: boolean; at: string }>;
}

async function read(fs: ProjectFs, root: string): Promise<TrustFile> {
  const file = joinPath(root, TRUST_FILE);
  if (!(await fs.exists(file))) return { trust_version: 1, confirmed: {} };
  try {
    const raw = JSON.parse(await fs.readText(file)) as Partial<TrustFile>;
    return { trust_version: 1, confirmed: raw.confirmed && typeof raw.confirmed === 'object' ? raw.confirmed : {} };
  } catch {
    return { trust_version: 1, confirmed: {} };
  }
}

/**
 * Pode executar? Oficial e revisado, sempre. Local, só se esta máquina já confirmou este mesmo pacote
 * (mesmo `integrity`); o embutido vale por id, porque o código é do próprio projeto e muda a cada edição.
 */
export async function isTrusted(fs: ProjectFs, root: string, id: string, entry: LockEntry): Promise<boolean> {
  if (entry.trust === 'official' || entry.trust === 'reviewed') return true;
  const rec = (await read(fs, root)).confirmed[id];
  if (!rec) return false;
  if (entry.embedded) return true;
  return rec.integrity !== undefined && rec.integrity === entry.integrity;
}

export async function confirmTrust(fs: ProjectFs, root: string, id: string, entry: LockEntry, at: string): Promise<void> {
  const file = await read(fs, root);
  file.confirmed[id] = { version: entry.version, ...(entry.integrity ? { integrity: entry.integrity } : {}), ...(entry.embedded ? { embedded: true } : {}), at };
  await fs.writeText(joinPath(root, TRUST_FILE), formatJson(file));
}

export async function revokeTrust(fs: ProjectFs, root: string, id: string): Promise<void> {
  const file = await read(fs, root);
  if (!(id in file.confirmed)) return;
  delete file.confirmed[id];
  await fs.writeText(joinPath(root, TRUST_FILE), formatJson(file));
}
