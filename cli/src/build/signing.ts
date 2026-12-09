/**
 * Assinatura de código no pós-exportação (Build System §3 passo 9, §11; aviso B010), tarefa M5-11.
 *
 * O perfil vem de duas fontes. As variáveis de ambiente `VNSTUDIO_SIGN_<PLATAFORMA>_*` (a CLI de CI, BS §11) ganham.
 * Sem elas, vale o perfil que `build.signing.<plataforma>` nomeia no `project.json`, guardado no cofre do sistema
 * (`signing/<nome>`, JSON com os campos de `SigningProfile`; BS §3 passo 9, Req §7.1) e lido igual pelo Studio e pela CLI.
 * Sem perfil, ou sem a ferramenta, a plataforma sai sem assinatura e o relatório traz B010.
 *
 * - Windows: `VNSTUDIO_SIGN_WINDOWS_CERT` (`.pfx`), `_PASSWORD` e, opcional, `_TIMESTAMP_URL`; assina o `.exe` com `osslsigncode`.
 * - macOS: `VNSTUDIO_SIGN_MACOS_IDENTITY` (identidade do `codesign`); só em hospedeiro macOS, no `.app` do zip.
 *   Com `VNSTUDIO_SIGN_MACOS_APPLE_ID`, `_TEAM_ID` e `_NOTARY_PASSWORD` (senha de app), notariza com `notarytool` e grampeia o tíquete.
 * - Linux e Web não têm assinatura de código no v1.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readZip } from '../plugins/zip.js';
import { exportFileName, type Platform } from './export-presets.js';
import { spawnRunner, type ExportRunner } from './export.js';
import type { SecretVault } from './vault.js';

export interface SignResult {
  signed: boolean;
  /** Motivo de não ter assinado ou erro da ferramenta, para o relatório. */
  message?: string;
}

export interface SignOptions {
  env?: NodeJS.ProcessEnv;
  run?: ExportRunner;
  /** Plataforma do hospedeiro; padrão `process.platform`. */
  host?: NodeJS.Platform;
  /** `build.signing` do projeto: nome do perfil de cada plataforma no cofre. */
  profiles?: { windows?: string | undefined; macos?: string | undefined };
  vault?: SecretVault;
}

/** O que um perfil guarda no cofre (`signing/<nome>`). Todos os campos são texto. */
export interface SigningProfile {
  /** Windows: caminho do `.pfx`. */
  cert?: string;
  password?: string;
  timestamp_url?: string;
  /** macOS: identidade do `codesign`. */
  identity?: string;
  /** macOS, notarização: Apple ID, Team ID e senha específica de app. */
  apple_id?: string;
  team_id?: string;
  notary_password?: string;
}

export const signingAccount = (name: string): string => `signing/${name}`;

/** Lê o perfil do cofre; `undefined` se não existe ou está ilegível. */
export async function readSigningProfile(vault: SecretVault, name: string): Promise<SigningProfile | undefined> {
  const raw = await vault.get(signingAccount(name));
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as SigningProfile) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeSigningProfile(vault: SecretVault, name: string, profile: SigningProfile): Promise<void> {
  await vault.set(signingAccount(name), JSON.stringify(profile));
}

const ENV_FIELDS: Record<keyof SigningProfile, string> = {
  cert: 'CERT',
  password: 'PASSWORD',
  timestamp_url: 'TIMESTAMP_URL',
  identity: 'IDENTITY',
  apple_id: 'APPLE_ID',
  team_id: 'TEAM_ID',
  notary_password: 'NOTARY_PASSWORD',
};

/** Perfil efetivo da plataforma: o cofre dá a base e as variáveis de ambiente sobrescrevem campo a campo. */
async function resolveProfile(env: NodeJS.ProcessEnv, platform: Platform, o: SignOptions): Promise<SigningProfile> {
  const name = platform === 'windows' || platform === 'macos' ? o.profiles?.[platform] : undefined;
  const fromVault = name && o.vault ? ((await readSigningProfile(o.vault, name)) ?? {}) : {};
  const out: SigningProfile = { ...fromVault };
  for (const [field, suffix] of Object.entries(ENV_FIELDS) as [keyof SigningProfile, string][]) {
    const v = env[`VNSTUDIO_SIGN_${platform.toUpperCase()}_${suffix}`];
    if (v) out[field] = v;
  }
  return out;
}

const missingProfile = (platform: Platform, field: string, name: string | undefined): string =>
  name ? `o perfil "${name}" não está no cofre deste computador ou não tem ${field}` : `sem perfil de assinatura (build.signing.${platform} ou VNSTUDIO_SIGN_${platform.toUpperCase()}_${field.toUpperCase()})`;

/** Assina a saída de `outDir` (a pasta do export da plataforma). Não lança: devolve `signed: false` com o motivo. */
export async function signOutput(platform: Platform, outDir: string, executableName: string, title: string, o: SignOptions = {}): Promise<SignResult> {
  const env = o.env ?? process.env;
  const run = o.run ?? spawnRunner;
  if (platform === 'windows') {
    const prof = await resolveProfile(env, 'windows', o);
    const cert = prof.cert;
    if (!cert) return { signed: false, message: missingProfile('windows', 'cert', o.profiles?.windows) };
    const exe = join(outDir, exportFileName('windows', executableName));
    const signed = `${exe}.signed`;
    const stamp = prof.timestamp_url;
    const pass = prof.password;
    const res = await run({
      command: 'osslsigncode',
      args: ['sign', '-pkcs12', cert, ...(pass ? ['-pass', pass] : []), '-n', title, ...(stamp ? ['-t', stamp] : []), '-in', exe, '-out', signed],
    });
    if (res.code !== 0 || !existsSync(signed)) {
      await rm(signed, { force: true });
      return { signed: false, message: `osslsigncode falhou: ${res.output.trim().split('\n').slice(-3).join(' ')}` };
    }
    await rename(signed, exe);
    return { signed: true };
  }
  if (platform === 'macos') {
    const prof = await resolveProfile(env, 'macos', o);
    const identity = prof.identity;
    if (!identity) return { signed: false, message: missingProfile('macos', 'identity', o.profiles?.macos) };
    if ((o.host ?? process.platform) !== 'darwin') return { signed: false, message: 'a assinatura do macOS só roda em um Mac (codesign)' };
    const zip = join(outDir, exportFileName('macos', executableName));
    const work = join(outDir, '.sign');
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    try {
      for (const e of readZip(await readFile(zip))) {
        if (e.path.endsWith('/')) continue;
        const target = join(work, ...e.path.split('/'));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, e.data, { mode: 0o755 });
      }
      const app = (await readdir(work)).find((n) => n.endsWith('.app'));
      if (!app) return { signed: false, message: 'o zip do macOS não traz um .app' };
      const res = await run({ command: 'codesign', args: ['--force', '--deep', '--options', 'runtime', '--sign', identity, join(work, app)] });
      if (res.code !== 0) return { signed: false, message: `codesign falhou: ${res.output.trim().split('\n').slice(-3).join(' ')}` };
      let notarized = false;
      if (prof.apple_id && prof.team_id && prof.notary_password) {
        // A notarização envia um zip do `.app`, espera o resultado e grampeia o tíquete no próprio `.app`.
        const probe = join(work, 'notarizar.zip');
        const zipped = await run({ command: 'ditto', args: ['-c', '-k', '--keepParent', join(work, app), probe] });
        if (zipped.code !== 0) return { signed: false, message: `ditto falhou: ${zipped.output.trim().split('\n').slice(-3).join(' ')}` };
        const sent = await run({
          command: 'xcrun',
          args: ['notarytool', 'submit', probe, '--wait', '--apple-id', prof.apple_id, '--team-id', prof.team_id, '--password', prof.notary_password],
          timeoutMs: 30 * 60_000,
        });
        if (sent.code !== 0 || !/status:\s*Accepted/i.test(sent.output)) {
          return { signed: false, message: `a notarização da Apple não aceitou o app: ${sent.output.trim().split('\n').slice(-3).join(' ')}` };
        }
        const stapled = await run({ command: 'xcrun', args: ['stapler', 'staple', join(work, app)] });
        if (stapled.code !== 0) return { signed: false, message: `stapler falhou: ${stapled.output.trim().split('\n').slice(-3).join(' ')}` };
        await rm(probe, { force: true });
        notarized = true;
      }
      // `ditto` preserva as permissões e os links do `.app`; o writeZip as normalizaria e quebraria o executável.
      const packed = await run({ command: 'ditto', args: ['-c', '-k', '--keepParent', join(work, app), zip] });
      if (packed.code !== 0) return { signed: false, message: `ditto falhou: ${packed.output.trim().split('\n').slice(-3).join(' ')}` };
      return notarized ? { signed: true, message: 'notarizado pela Apple' } : { signed: true };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  return { signed: false, message: `${platform} não tem assinatura de código no v1` };
}
