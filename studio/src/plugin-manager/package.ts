import { strFromU8, unzipSync } from 'fflate';
import type { PluginManifest } from '@vnstudio/plugin-schema';

/** Tamanho acima do qual "Guardar no projeto" sugere Git LFS (spec 09 §3.3). */
export const LFS_SUGGESTION_BYTES = 10 * 1024 * 1024;
export const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;

/** `sha256-<base64>` do arquivo inteiro, no formato SRI (Plugin SDK §2.3). */
export async function sriSha256(data: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
  let bin = '';
  for (const b of digest) bin += String.fromCharCode(b);
  return `sha256-${btoa(bin)}`;
}

export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageError';
  }
}

/** Lê o `plugin.json` da raiz de um `.vnplugin`. Pacote que não abre, ou sem manifesto, é `PackageError`. */
export function readPackageManifest(pkg: Uint8Array): PluginManifest {
  if (pkg.length > MAX_PACKAGE_BYTES) throw new PackageError('O pacote passa de 100 MB.');
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(pkg, { filter: (f) => f.name === 'plugin.json' });
  } catch (err) {
    throw new PackageError(`O arquivo não é um pacote .vnplugin válido (${(err as Error).message}).`);
  }
  const raw = files['plugin.json'];
  if (!raw) throw new PackageError('O pacote não tem plugin.json na raiz.');
  try {
    const manifest = JSON.parse(strFromU8(raw)) as PluginManifest;
    if (typeof manifest.id !== 'string' || typeof manifest.version !== 'string' || typeof manifest.namespace !== 'string') {
      throw new Error('faltam id, namespace ou version');
    }
    return manifest;
  } catch (err) {
    throw new PackageError(`O plugin.json do pacote está inválido (${(err as Error).message}).`);
  }
}
