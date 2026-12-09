/** Perfis de assinatura de código desta máquina (BS §3.3): o Studio chama `vnstudio sign-profile` pelo comando nativo. */
import { invoke, isTauri } from '@tauri-apps/api/core';

export interface SigningProfileEntry {
  name: string;
  platform: 'windows' | 'macos';
}

export interface NewSigningProfile {
  name: string;
  platform: 'windows' | 'macos';
  cert?: string;
  password?: string;
  timestampUrl?: string;
  identity?: string;
  appleId?: string;
  teamId?: string;
  notaryPassword?: string;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

export interface SigningIo {
  /** `null` quando o app nativo não está disponível (navegador, testes). */
  list(): Promise<SigningProfileEntry[] | null>;
  save(profile: NewSigningProfile): Promise<void>;
  remove(name: string): Promise<void>;
}

const run = (args: string[], password?: string, notaryPassword?: string) =>
  invoke<Run>('sign_profile_run', { args, password: password ?? null, notaryPassword: notaryPassword ?? null });
const fail = (r: Run): Error => new Error(r.stderr.replace(/^erro:\s*/m, '').trim() || `código ${r.code}`);

/** Argumentos de `vnstudio sign-profile set` para o formulário. Sem segredos: eles vão por variável de ambiente. */
export function setArgs(p: NewSigningProfile): string[] {
  const a = ['set', p.name, '--platform', p.platform];
  const add = (flag: string, v: string | undefined) => v && v.trim() && a.push(flag, v.trim());
  if (p.platform === 'windows') {
    add('--cert', p.cert);
    add('--timestamp-url', p.timestampUrl);
  } else {
    add('--identity', p.identity);
    add('--apple-id', p.appleId);
    add('--team-id', p.teamId);
  }
  return a;
}

export const nativeSigningIo: SigningIo = {
  async list() {
    if (!isTauri()) return null;
    const r = await run(['list', '--json']);
    if (r.code !== 0) throw fail(r);
    const index = JSON.parse(r.stdout || '{}') as Record<string, { platform: 'windows' | 'macos' }>;
    return Object.entries(index)
      .map(([name, e]) => ({ name, platform: e.platform }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  async save(p) {
    const r = await run(setArgs(p), p.platform === 'windows' ? p.password : undefined, p.platform === 'macos' ? p.notaryPassword : undefined);
    if (r.code !== 0) throw fail(r);
  },
  async remove(name) {
    const r = await run(['remove', name]);
    if (r.code !== 0) throw fail(r);
  },
};
