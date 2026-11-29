import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmod, mkdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { PINNED_GODOT } from '../build/godot-project.js';
import { type HttpGet } from '../plugins/http.js';
import { readZip } from '../plugins/zip.js';

export { PINNED_GODOT };

export interface Host {
  platform: NodeJS.Platform;
  arch: string;
}

export const currentHost = (): Host => ({ platform: process.platform, arch: process.arch });

export function godotRoot(home: string = homedir()): string {
  return join(home, '.vnstudio', 'godot');
}

/** Nome do ZIP oficial do editor (build padrão, sem .NET) e o caminho do executável dentro da pasta de instalação. */
export function godotAsset(version: string, host: Host = currentHost()): { zip: string; exe: string } {
  const base = `Godot_v${version}-stable`;
  if (host.platform === 'win32') return { zip: `${base}_win64.exe.zip`, exe: `${base}_win64_console.exe` };
  if (host.platform === 'darwin') return { zip: `${base}_macos.universal.zip`, exe: join('Godot.app', 'Contents', 'MacOS', 'Godot') };
  const arch = host.arch === 'arm64' ? 'arm64' : host.arch === 'ia32' ? 'x86_32' : 'x86_64';
  return { zip: `${base}_linux.${arch}.zip`, exe: `${base}_linux.${arch}` };
}

export function godotUrl(version: string, file: string): string {
  return `https://github.com/godotengine/godot/releases/download/${version}-stable/${file}`;
}

/** Executável do Godot instalado por `vnplugin godot install`, se existir. */
export async function installedGodot(version: string = PINNED_GODOT, home?: string, host?: Host): Promise<string | undefined> {
  const exe = join(godotRoot(home), version, godotAsset(version, host).exe);
  return (await stat(exe).then((s) => s.isFile()).catch(() => false)) ? exe : undefined;
}

/** `--godot`, `VNSTUDIO_GODOT`, o instalado em `~/.vnstudio/godot/<versão>/` ou `godot` no PATH. */
export async function resolveGodot(explicit?: string, env: NodeJS.ProcessEnv = process.env, home?: string): Promise<string> {
  return explicit ?? env.VNSTUDIO_GODOT ?? (await installedGodot(PINNED_GODOT, home)) ?? 'godot';
}

/** Baixa o editor, confere o SHA-512 da Release e descompacta em `~/.vnstudio/godot/<versão>/`. */
export async function installGodot(
  http: HttpGet,
  opts: { version?: string; home?: string; host?: Host } = {},
): Promise<string> {
  const version = opts.version ?? PINNED_GODOT;
  const { zip, exe } = godotAsset(version, opts.host);
  const dir = join(godotRoot(opts.home), version);
  const [sums, file] = [await http(godotUrl(version, 'SHA512-SUMS.txt')), await http(godotUrl(version, zip))];
  if (sums.status !== 200) throw new Error(`não achei a lista de hashes do Godot ${version} (HTTP ${sums.status})`);
  if (file.status !== 200) throw new Error(`não consegui baixar ${zip} (HTTP ${file.status})`);
  const want = new TextDecoder()
    .decode(sums.body)
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .find((p) => p[1]?.replace(/^\*/, '') === zip)?.[0];
  if (!want) throw new Error(`a lista de hashes do Godot ${version} não traz ${zip}`);
  const got = createHash('sha512').update(file.body).digest('hex');
  if (got !== want.toLowerCase()) throw new Error(`o hash de ${zip} não confere (esperado ${want}, obtido ${got})`);
  for (const e of readZip(file.body)) {
    const target = join(dir, ...e.path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, e.data);
  }
  const exePath = join(dir, exe);
  if (!(await stat(exePath).catch(() => undefined))) throw new Error(`${zip} não trouxe ${exe}`);
  await chmod(exePath, 0o755);
  return exePath;
}

/** Roda um processo herdando o terminal; devolve o código de saída. */
export function runProcess(cmd: string, args: string[], cwd: string, detached = false, quiet = false): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, stdio: detached || quiet ? 'ignore' : 'inherit', detached });
    p.on('error', (err) => {
      console.error(`não consegui rodar ${cmd}: ${err.message}`);
      resolve(127);
    });
    if (detached) {
      p.unref();
      resolve(0);
    } else p.on('close', (code) => resolve(code ?? 1));
  });
}

/** Versão do executável (`godot --version`), ou `undefined` se não roda. */
export function godotVersion(cmd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(cmd, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] });
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => resolve(undefined));
    p.on('close', (code) => resolve(code === 0 ? out.trim() : undefined));
  });
}

