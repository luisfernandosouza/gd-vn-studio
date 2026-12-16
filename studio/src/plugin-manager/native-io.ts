import { invoke, isTauri } from '@tauri-apps/api/core';
import { homeDir, join } from '@tauri-apps/api/path';
import type { ProjectFs } from '../project-manager/fs';
import { readNativeBytes, writeNativeBytes } from '../native-bytes';
import { MemoryFs } from '../project-manager/memory-fs';
import type { BinaryFs, PluginManagerIo } from './io';
import { nativeHttpGet, webHttpGet } from './io';

const parentOf = (path: string): string => path.replace(/\\/g, '/').replace(/\/[^/]*$/, '');

/** Bytes pelos comandos nativos de arquivos binários (`sheet_io.rs`); cria a pasta antes de gravar. */
function tauriBytes(fs: ProjectFs): BinaryFs {
  return {
    readBytes: (path) => readNativeBytes(path),
    writeBytes: async (path, data) => {
      await fs.createDir(parentOf(path));
      await writeNativeBytes(path, data);
    },
  };
}

/** O token do GitHub pelo comando nativo; qualquer falha vira "sem token", nunca erro de instalação. */
export async function githubTokenFromApp(call: (cmd: string) => Promise<string | null | undefined>): Promise<string | undefined> {
  try {
    return (await call('github_token_read')) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Disco, rede e cache do app. O cache fica em `~/.vnstudio/cache/plugins` (Build System §10.2).
 * O token do GitHub vem da CLI embutida (`vnstudio github-token`: `VNSTUDIO_GITHUB_TOKEN` ou o chaveiro do sistema, #237);
 * sem token só repositórios públicos funcionam.
 */
export async function nativePluginIo(fs: ProjectFs): Promise<PluginManagerIo> {
  if (isTauri()) {
    return {
      fs,
      bytes: tauriBytes(fs),
      http: nativeHttpGet((url, headers) => invoke<ArrayBuffer>('plugin_http_get', { url, headers })),
      githubToken: () => githubTokenFromApp((cmd) => invoke<string | null>(cmd)),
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
