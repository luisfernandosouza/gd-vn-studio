import { NetworkError } from '../../../cli/src/plugins/errors';
import type { HttpGet } from '../../../cli/src/plugins/http';
import type { ProjectFs } from '../project-manager/fs';

/** Leitura e gravação de arquivos binários (pacotes `.vnplugin`); o `ProjectFs` só fala texto. */
export interface BinaryFs {
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
}

/**
 * Tudo que o Plugin Manager pede ao mundo de fora: disco, rede, token do GitHub e a pasta do cache de
 * pacotes (`~/.vnstudio/cache/plugins`, Build System §10.2). Nos testes, cada parte é trocada por uma falsa.
 */
export interface PluginManagerIo {
  fs: ProjectFs;
  bytes: BinaryFs;
  http: HttpGet;
  /** Token só de leitura do chaveiro do sistema (spec 09 §3.1). Nunca fica no projeto. */
  githubToken: () => Promise<string | undefined>;
  cacheRoot: string;
  catalogUrl?: string;
  now?: () => string;
}

/** GET pelo `fetch` da janela. Sem resposta (sem internet) vira `NetworkError`; status de erro volta normalmente. */
export const webHttpGet: HttpGet = async (url, headers = {}) => {
  let res: Response;
  try {
    res = await fetch(url, { headers, redirect: 'follow' });
  } catch (err) {
    throw new NetworkError(`sem resposta de ${url}`, { cause: err });
  }
  return { status: res.status, body: new Uint8Array(await res.arrayBuffer()) };
};
