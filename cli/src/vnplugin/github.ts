import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const GITHUB_API = 'https://api.github.com';

export interface GithubResponse {
  status: number;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface GithubRequest {
  body?: unknown;
  /** Corpo binário (upload de asset de Release). */
  raw?: Uint8Array;
  contentType?: string;
}

/** Cliente mínimo da API do GitHub; os testes trocam por um falso. `url` é absoluta ou começa em `/`. */
export interface GithubClient {
  request(method: string, url: string, req?: GithubRequest): Promise<GithubResponse>;
}

export class GithubError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GithubError';
  }
}

/** Cliente real, com `fetch`. O token só vive na memória do processo. */
export function fetchGithub(token: string, fetchFn: typeof fetch = fetch): GithubClient {
  return {
    async request(method, url, req = {}) {
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'vnstudio-cli',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      let body: string | Uint8Array | undefined;
      if (req.raw) {
        headers['Content-Type'] = req.contentType ?? 'application/octet-stream';
        body = req.raw;
      } else if (req.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(req.body);
      }
      let res: Response;
      try {
        res = await fetchFn(url.startsWith('/') ? `${GITHUB_API}${url}` : url, { method, headers, ...(body !== undefined ? { body } : {}) });
      } catch (e) {
        throw new GithubError(`sem resposta do GitHub: ${(e as Error).message}`);
      }
      const text = await res.text();
      let json: unknown;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = undefined;
      }
      return { status: res.status, json };
    },
  };
}

export interface TokenSources {
  env?: NodeJS.ProcessEnv;
  /** Token do `gh` já configurado (`gh auth token`). */
  gh?: () => Promise<string | undefined>;
  /** Fluxo de dispositivo; só roda se as fontes acima não deram token. */
  device?: () => Promise<string>;
}

export const ghCliToken = async (): Promise<string | undefined> => {
  try {
    const { stdout } = await run('gh', ['auth', 'token']);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
};

/**
 * Autenticação do `publish` e do `revoke` (SDK §13.5, passo 2): `GH_TOKEN`/`GITHUB_TOKEN`, o token do `gh` já
 * configurado ou o login pelo fluxo de dispositivo. A CLI nunca guarda a senha nem grava o token em disco.
 */
export async function resolveGithubToken(s: TokenSources = {}): Promise<string> {
  const env = s.env ?? process.env;
  const fromEnv = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const fromGh = await (s.gh ?? ghCliToken)();
  if (fromGh) return fromGh;
  if (s.device) return await s.device();
  throw new GithubError('sem credencial do GitHub: defina GH_TOKEN, rode `gh auth login` ou use o login por dispositivo (VNSTUDIO_GITHUB_CLIENT_ID)');
}

export interface DeviceFlowOptions {
  clientId: string;
  scope?: string;
  fetchFn?: typeof fetch;
  /** Mostra o código ao usuário. */
  prompt: (userCode: string, verificationUri: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** Login do GitHub por fluxo de dispositivo (RFC 8628). Devolve o token de acesso. */
export async function deviceFlowLogin(o: DeviceFlowOptions): Promise<string> {
  const f = o.fetchFn ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const post = async (url: string, params: Record<string, string>) => {
    const res = await f(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'vnstudio-cli' },
      body: JSON.stringify(params),
    });
    return (await res.json()) as Record<string, unknown>;
  };
  const start = await post('https://github.com/login/device/code', { client_id: o.clientId, scope: o.scope ?? 'public_repo' });
  const deviceCode = String(start.device_code ?? '');
  if (!deviceCode) throw new GithubError(`o GitHub recusou o login por dispositivo: ${String(start.error_description ?? start.error ?? 'resposta inesperada')}`);
  o.prompt(String(start.user_code), String(start.verification_uri));
  let interval = Number(start.interval ?? 5) * 1000;
  const deadline = Date.now() + Number(start.expires_in ?? 900) * 1000;
  while (Date.now() < deadline) {
    await sleep(interval);
    const r = await post('https://github.com/login/oauth/access_token', {
      client_id: o.clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (typeof r.access_token === 'string') return r.access_token;
    if (r.error === 'slow_down') interval += 5000;
    else if (r.error !== 'authorization_pending') throw new GithubError(`login por dispositivo falhou: ${String(r.error_description ?? r.error)}`);
  }
  throw new GithubError('o código do login por dispositivo expirou; rode o comando de novo');
}
