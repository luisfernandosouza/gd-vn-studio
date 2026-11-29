/**
 * Assinatura de código no pós-exportação (Build System §3 passo 9, §11; aviso B010), tarefa M5-11.
 *
 * Os perfis vêm de variáveis de ambiente `VNSTUDIO_SIGN_<PLATAFORMA>_*` (a CLI de CI, BS §11); o cofre do sistema
 * é do Studio. Sem perfil, ou sem a ferramenta, a plataforma sai sem assinatura e o relatório traz B010.
 *
 * - Windows: `VNSTUDIO_SIGN_WINDOWS_CERT` (`.pfx`), `_PASSWORD` e, opcional, `_TIMESTAMP_URL`; assina o `.exe` com `osslsigncode`.
 * - macOS: `VNSTUDIO_SIGN_MACOS_IDENTITY` (identidade do `codesign`); só em hospedeiro macOS, no `.app` do zip.
 * - Linux e Web não têm assinatura de código no v1.
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readZip } from '../plugins/zip.js';
import { exportFileName, type Platform } from './export-presets.js';
import { spawnRunner, type ExportRunner } from './export.js';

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
}

const profile = (env: NodeJS.ProcessEnv, platform: Platform, name: string): string | undefined => env[`VNSTUDIO_SIGN_${platform.toUpperCase()}_${name}`] || undefined;

/** Assina a saída de `outDir` (a pasta do export da plataforma). Não lança: devolve `signed: false` com o motivo. */
export async function signOutput(platform: Platform, outDir: string, executableName: string, title: string, o: SignOptions = {}): Promise<SignResult> {
  const env = o.env ?? process.env;
  const run = o.run ?? spawnRunner;
  if (platform === 'windows') {
    const cert = profile(env, 'windows', 'CERT');
    if (!cert) return { signed: false, message: 'sem perfil de assinatura (VNSTUDIO_SIGN_WINDOWS_CERT)' };
    const exe = join(outDir, exportFileName('windows', executableName));
    const signed = `${exe}.signed`;
    const stamp = profile(env, 'windows', 'TIMESTAMP_URL');
    const pass = profile(env, 'windows', 'PASSWORD');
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
    const identity = profile(env, 'macos', 'IDENTITY');
    if (!identity) return { signed: false, message: 'sem perfil de assinatura (VNSTUDIO_SIGN_MACOS_IDENTITY)' };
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
      // `ditto` preserva as permissões e os links do `.app`; o writeZip as normalizaria e quebraria o executável.
      const packed = await run({ command: 'ditto', args: ['-c', '-k', '--keepParent', join(work, app), zip] });
      if (packed.code !== 0) return { signed: false, message: `ditto falhou: ${packed.output.trim().split('\n').slice(-3).join(' ')}` };
      return { signed: true };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  return { signed: false, message: `${platform} não tem assinatura de código no v1` };
}
