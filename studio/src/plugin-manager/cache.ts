import { joinPath } from '../project-manager/fs';
import type { PluginManagerIo } from './io';
import { sriSha256 } from './package';

/** Caminho do pacote no cache: `<raiz>/<id>/<versão>/<id>-<versão>.vnplugin` (Build System §10.2). */
export const cachePath = (io: PluginManagerIo, id: string, version: string): string =>
  joinPath(io.cacheRoot, id, version, `${id}-${version}.vnplugin`);

/** Pacote do cache. Com `integrity`, um arquivo de outro hash é descartado (o pacote é baixado de novo). */
export async function cacheGet(io: PluginManagerIo, id: string, version: string, integrity?: string): Promise<Uint8Array | undefined> {
  const file = cachePath(io, id, version);
  if (!(await io.fs.exists(file))) return undefined;
  const data = await io.bytes.readBytes(file);
  if (integrity && (await sriSha256(data)) !== integrity) {
    await io.fs.removeFile(file);
    return undefined;
  }
  return data;
}

export async function cachePut(io: PluginManagerIo, id: string, version: string, data: Uint8Array): Promise<string> {
  const file = cachePath(io, id, version);
  await io.bytes.writeBytes(file, data);
  return file;
}
