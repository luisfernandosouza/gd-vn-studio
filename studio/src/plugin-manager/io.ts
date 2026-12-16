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

/**
 * GET pelo lado nativo (comando `plugin_http_get`), sem CORS (#387). A resposta vem em bytes crus:
 * 2 bytes de status (big-endian) e depois o corpo. Só vale para hosts do GitHub; erro de rede vira `NetworkError`.
 */
export function nativeHttpGet(call: (url: string, headers: Record<string, string>) => Promise<ArrayBuffer | Uint8Array>): HttpGet {
  return async (url, headers = {}) => {
    let raw: Uint8Array;
    try {
      const r = await call(url, headers);
      raw = r instanceof Uint8Array ? r : new Uint8Array(r);
    } catch (err) {
      throw new NetworkError(`sem resposta de ${url}`, { cause: err });
    }
    if (raw.length < 2) throw new NetworkError(`resposta inválida de ${url}`);
    return { status: (raw[0]! << 8) | raw[1]!, body: raw.slice(2) };
  };
}
