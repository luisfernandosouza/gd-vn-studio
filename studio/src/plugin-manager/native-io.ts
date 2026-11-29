import { invoke, isTauri } from '@tauri-apps/api/core';
import { homeDir, join } from '@tauri-apps/api/path';
import type { ProjectFs } from '../project-manager/fs';
import { MemoryFs } from '../project-manager/memory-fs';
import type { BinaryFs, PluginManagerIo } from './io';
import { webHttpGet } from './io';

const parentOf = (path: string): string => path.replace(/\\/g, '/').replace(/\/[^/]*$/, '');

/** Bytes pelos comandos nativos de arquivos binários (`sheet_io.rs`); cria a pasta antes de gravar. */
function tauriBytes(fs: ProjectFs): BinaryFs {
  return {
    readBytes: async (path) => new Uint8Array(await invoke<number[]>('sheet_read_bytes', { path })),
    writeBytes: async (path, data) => {
      await fs.createDir(parentOf(path));
      await invoke<void>('sheet_write_bytes', { path, contents: Array.from(data) });
    },
  };
}

/**
 * Disco, rede e cache do app. O cache fica em `~/.vnstudio/cache/plugins` (Build System §10.2).
 * O token do GitHub ainda não é lido do chaveiro pelo app: sem ele só repositórios públicos funcionam.
 */
export async function nativePluginIo(fs: ProjectFs): Promise<PluginManagerIo> {
  if (isTauri()) {
    return {
      fs,
      bytes: tauriBytes(fs),
      http: webHttpGet,
      githubToken: async () => undefined,
      cacheRoot: await join(await homeDir(), '.vnstudio', 'cache', 'plugins'),
    };
  }
  // navegador de desenvolvimento: tudo na memória
  const mem = fs instanceof MemoryFs ? fs : new MemoryFs();
  const blobs = new Map<string, Uint8Array>();
  return {
    fs: mem,
    bytes: {
      readBytes: async (path) => {
        const b = blobs.get(path);
        if (!b) throw new Error(`${path}: arquivo não encontrado`);
        return b;
      },
      writeBytes: async (path, data) => {
        blobs.set(path, data);
        await mem.writeText(path, '');
      },
    },
    http: webHttpGet,
    githubToken: async () => undefined,
    cacheRoot: '/cache/plugins',
  };
}
