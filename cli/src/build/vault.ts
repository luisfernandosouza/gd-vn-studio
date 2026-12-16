/**
 * Cofre do sistema operacional para os segredos do build (Build System §8.1): a chave de saves fica
 * em `vnstudio/<project_id>/save-key` e nunca na pasta do projeto. Mesmo mecanismo do token do GitHub
 * (`plugins/credentials.ts`): Keychain no macOS, Secret Service no Linux, Credential Manager no Windows.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { KEYCHAIN_SERVICE, windowsCredRead } from '../plugins/credentials.js';

const run = promisify(execFile);

/** O cofre do sistema não existe nesta máquina (no Linux, falta o `secret-tool` do pacote `libsecret-tools`). */
export class VaultUnavailableError extends Error {
  constructor(readonly tool: string) {
    super(`${tool} não está instalado`);
    this.name = 'VaultUnavailableError';
  }
}

const isMissingTool = (e: unknown): boolean => (e as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';

export interface SecretVault {
  /** `undefined` quando não há entrada ou o cofre não existe nesta máquina. */
  get(account: string): Promise<string | undefined>;
  /** Guarda o segredo; lança se o cofre não estiver disponível. */
  set(account: string, value: string): Promise<void>;
  /** Apaga a entrada; sem entrada não é erro. */
  delete(account: string): Promise<void>;
}

/** Conta de um segredo do projeto no cofre: `<project_id>/save-key` (BS §8.1). */
export const vaultAccount = (projectId: string, name: 'save-key' | 'pck-key'): string => `${projectId}/${name}`;

function feed(cmd: string, args: string[], input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    child.on('error', (e) => reject(isMissingTool(e) ? new VaultUnavailableError(cmd) : e));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `${cmd} saiu com ${code}`))));
    child.stdin.end(input);
  });
}

export const systemVault: SecretVault = {
  async get(account) {
    try {
      if (process.platform === 'darwin') {
        const { stdout } = await run('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w']);
        return stdout.trim() || undefined;
      }
      if (process.platform === 'win32') {
        const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsCredRead(`${KEYCHAIN_SERVICE}:${account}`)], {
          windowsHide: true,
        });
        return stdout.trim() || undefined;
      }
      const { stdout } = await run('secret-tool', ['lookup', 'service', KEYCHAIN_SERVICE, 'account', account]);
      return stdout.trim() || undefined;
    } catch {
      return undefined;
    }
  },
  async set(account, value) {
    if (process.platform === 'darwin') {
      await run('security', ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', account, '-w', value]);
    } else if (process.platform === 'win32') {
      await run('cmdkey', [`/generic:${KEYCHAIN_SERVICE}:${account}`, `/user:${KEYCHAIN_SERVICE}`, `/pass:${value}`], { windowsHide: true });
    } else {
      await feed('secret-tool', ['store', `--label=VN Studio ${account}`, 'service', KEYCHAIN_SERVICE, 'account', account], value);
    }
  },
  async delete(account) {
    try {
      if (process.platform === 'darwin') await run('security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account]);
      else if (process.platform === 'win32') await run('cmdkey', [`/delete:${KEYCHAIN_SERVICE}:${account}`], { windowsHide: true });
      else await run('secret-tool', ['clear', 'service', KEYCHAIN_SERVICE, 'account', account]);
    } catch {
      // já não existia
    }
  },
};

/** Cofre em memória, para testes. */
export function memoryVault(initial: Record<string, string> = {}): SecretVault & { entries: Record<string, string> } {
  const entries = { ...initial };
  return {
    entries,
    get: async (a) => entries[a],
    set: async (a, v) => {
      entries[a] = v;
    },
    delete: async (a) => {
      delete entries[a];
    },
  };
}
