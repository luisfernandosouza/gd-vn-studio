/**
 * Exportação por plataforma (Build System §3 passos 8 e 9, §7, tarefa M5-09): roda
 * `godot --headless --export-release <preset>` uma vez por plataforma sobre o staging e monta a entrega
 * final (`.zip` ou `.tar.gz`, §7.2). Falha de uma plataforma (B001, B007) tira só ela do build; as demais seguem (§3).
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AssetCache } from './assets.js';
import { PINNED_GODOT } from './godot-project.js';
import { writeZip } from '../plugins/zip.js';
import { writeTarGz, type TarEntry } from './archive.js';
import {
  archiveFileName,
  EXECUTABLE_NAME_MARK,
  PROJECT_ID_MARK,
  exportFileName,
  isPlatform,
  PLATFORM_INFO,
  PLATFORMS,
  type Platform,
} from './export-presets.js';

/** Limite do §7.3 para o aviso B016: 100 MB. */
export const WEB_SIZE_WARNING_BYTES = 100 * 1024 * 1024;

export interface ExportCommand {
  command: string;
  args: string[];
  cwd?: string;
  /** Mata o processo depois desse tempo (a verificação do BS §12 tem limite de 60 s). */
  timeoutMs?: number;
}
export interface ExportRun {
  code: number | null;
  /** stdout e stderr, na ordem em que chegaram. */
  output: string;
}
export type ExportRunner = (c: ExportCommand) => Promise<ExportRun>;

export const spawnRunner: ExportRunner = (c) =>
  new Promise((done) => {
    const child = spawn(c.command, c.args, { cwd: c.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const timer = c.timeoutMs
      ? setTimeout(() => {
          output += `\ntempo esgotado (${c.timeoutMs} ms)`;
          child.kill('SIGKILL');
        }, c.timeoutMs)
      : undefined;
    child.stdout.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ code: null, output: `${output}${e.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, output });
    });
  });

export interface PlatformExport {
  platform: Platform;
  ok: boolean;
  /** `B001` (falta algo para esta plataforma) ou `B007` (o Godot falhou), só quando `ok` é falso. */
  code?: 'B001' | 'B007';
  message?: string;
  /** Trecho do log do Godot (a aba "Detalhes" do relatório). */
  log: string;
  /** Pasta com a saída do export, `out/<plataforma>/`. */
  outDir: string;
  /** Arquivo de entrega (§7.2). */
  archive?: string;
  /** Tamanho da entrega, em bytes. */
  archiveBytes?: number;
  /** A saída foi assinada (BS §9.2). */
  signed?: boolean;
  /** Avisos desta plataforma (B010, B016). */
  warnings: { code: string; message: string }[];
  /** Duração do export desta plataforma, em milissegundos (Req §7.2). */
  durationMs?: number;
}

export interface ExportOptions {
  /** Pasta do staging, com `project.godot` e `export_presets.cfg` (BS §4.2). */
  stagingDir: string;
  /** Plataformas a exportar; padrão: as do `export_presets.cfg`. */
  platforms?: readonly Platform[];
  /** Pasta `out/` com uma pasta por plataforma. Padrão: `out/` ao lado do staging (BS §4.1). */
  outDir?: string;
  /** Pasta que recebe as entregas finais (BS §9.1). Padrão: `<outDir>/dist`. */
  deliveryDir?: string;
  /** Executável do Godot. Padrão: `godot` no PATH. */
  godot?: string;
  /** Cache de import (BS §6.3). Padrão: o do projeto em `~/.vnstudio/import-cache`; `false` não usa. */
  assetCache?: AssetCache | false;
  run?: ExportRunner;
  /** O import do Godot já rodou neste staging (BS §3 passo 6, antes da verificação): não roda de novo. */
  alreadyImported?: boolean;
  /** Assinatura do pós-exportação (BS §3 passo 9), antes da entrega; padrão: nenhuma. */
  sign?: (platform: Platform, outDir: string, executableName: string) => Promise<{ signed: boolean; message?: string }>;
}

export class ExportError extends Error {
  constructor(
    message: string,
    /** `import`: falha do import do Godot, que interrompe o build inteiro (BS §3). */
    readonly stage: 'usage' | 'import' = 'usage',
  ) {
    super(message);
    this.name = 'ExportError';
  }
}

/** Valor `chave="texto"` ou `chave=valor` de uma seção de `.cfg`/`project.godot`. */
function cfgValue(text: string, key: string, from = 0): string | undefined {
  const re = new RegExp(`^${key.replace(/[/.]/g, '\\$&')}=(.*)$`, 'm');
  const m = re.exec(text.slice(from));
  if (!m) return undefined;
  const raw = m[1]!.trim();
  return raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
}

export interface StagingExportInfo {
  /** Plataformas com preset, na ordem do arquivo. */
  platforms: Platform[];
  /** Nome do executável, sem extensão (do `export_path` do preset). */
  executableName: string;
  /** `application/config/version` do `project.godot`. */
  version: string;
  /** `id` do projeto, do cabeçalho do `export_presets.cfg`. */
  projectId?: string;
  /** Staging de debug (`DEBUG_BUILD` do `build_config.gd`): exporta com `--export-debug` e a entrega leva `-debug` (BS §11.1). */
  debug: boolean;
}

/** Lê do staging o que a exportação precisa; o `export_presets.cfg` é a fonte (BS §7). */
export async function readExportInfo(stagingDir: string): Promise<StagingExportInfo> {
  const presetsPath = join(stagingDir, 'export_presets.cfg');
  if (!existsSync(presetsPath)) throw new ExportError(`falta ${presetsPath}: monte o staging com vnstudio stage`);
  const presets = await readFile(presetsPath, 'utf8');
  const platforms: Platform[] = [];
  const mark = new RegExp(`^; ${EXECUTABLE_NAME_MARK}(.*)$`, 'm').exec(presets);
  const executableName = mark ? (JSON.parse(mark[1]!) as string) : '';
  if (!executableName) throw new ExportError(`${presetsPath} não traz o nome do executável: monte o staging de novo`);
  for (const block of presets.split(/^\[preset\.\d+\]$/m).slice(1)) {
    const name = cfgValue(block, 'name');
    if (isPlatform(name)) platforms.push(name);
  }
  const godotProject = await readFile(join(stagingDir, 'project.godot'), 'utf8');
  const version = cfgValue(godotProject, 'config/version') ?? '0.0.0';
  const buildConfig = join(stagingDir, 'vn_runtime', 'build_config.gd');
  const debug = existsSync(buildConfig) && /^const DEBUG_BUILD = true$/m.test(await readFile(buildConfig, 'utf8'));
  const pid = new RegExp(`^; ${PROJECT_ID_MARK}(.*)$`, 'm').exec(presets);
  return { platforms, executableName, version, debug, ...(pid ? { projectId: JSON.parse(pid[1]!) as string } : {}) };
}

async function filesOf(dir: string): Promise<TarEntry[]> {
  const out: TarEntry[] = [];
  for (const d of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!d.isFile()) continue;
    const abs = join(d.parentPath, d.name);
    const rel = abs.slice(dir.length + 1).split(/[\\/]/).join('/');
    const info = await stat(abs);
    out.push({ path: rel, data: await readFile(abs), mode: info.mode & 0o111 ? 0o755 : 0o644 });
  }
  return out;
}

/** Causas conhecidas que viram B001 (falta algo para a plataforma, BS §3.1 passo 2). */
const MISSING_REQUIREMENT = /no export template found|export templates? .*(not found|missing)|invalid export template|rcedit|wine/i;

async function packageDelivery(platform: Platform, outDir: string, target: string, executableName: string): Promise<void> {
  const info = PLATFORM_INFO[platform];
  const entries = await filesOf(outDir);
  if (platform === 'macos') {
    // O Godot já grava um `.zip` com o `.app` e as permissões certas (BS §7.2): a entrega é esse arquivo.
    const zip = join(outDir, exportFileName('macos', executableName));
    if (!existsSync(zip)) throw new ExportError(`o Godot não gerou ${zip}`);
    await copyFile(zip, target);
    return;
  }
  if (info.archive === 'tar.gz') {
    const named = entries.map((e) => (e.path === exportFileName(platform, executableName) ? { ...e, mode: 0o755 } : e));
    await writeFile(target, writeTarGz(named));
    return;
  }
  await writeFile(target, writeZip(entries.map((e) => ({ path: e.path, data: e.data }))));
}

/** `godot --headless --import` (BS §3 passo 6); falha interrompe o build. */
export async function importStaging(stagingDir: string, godot: string, run: ExportRunner): Promise<void> {
  const imported = await run({ command: godot, args: ['--headless', '--path', stagingDir, '--import'] });
  if (imported.code !== 0) {
    throw new ExportError(`o import do Godot falhou (código ${imported.code}):\n${imported.output.split('\n').slice(-20).join('\n')}`, 'import');
  }
}

/** Exporta cada plataforma e monta a entrega (BS §3 passos 8 e 9). Não lança por falha de plataforma. */
export async function exportPlatforms(o: ExportOptions): Promise<PlatformExport[]> {
  const stagingDir = resolve(o.stagingDir);
  const info = await readExportInfo(stagingDir);
  const wanted = o.platforms ? PLATFORMS.filter((p) => o.platforms!.includes(p)) : info.platforms;
  for (const p of wanted) {
    if (!info.platforms.includes(p)) throw new ExportError(`o staging não tem preset para ${p} (tem: ${info.platforms.join(', ')})`);
  }
  const outRoot = resolve(o.outDir ?? join(dirname(stagingDir), 'out'));
  const delivery = resolve(o.deliveryDir ?? join(outRoot, 'dist'));
  const run = o.run ?? spawnRunner;
  const godot = o.godot ?? 'godot';
  await mkdir(delivery, { recursive: true });

  // Import do Godot (BS §3 passo 6). O staging já saiu com o cache restaurado (stageBuild); depois do import, guarda (BS §6.3).
  const cache = o.assetCache === false ? undefined : (o.assetCache ?? (info.projectId ? AssetCache.forProject(info.projectId, PINNED_GODOT) : undefined));
  if (!o.alreadyImported) {
    await importStaging(stagingDir, godot, run);
    await cache?.save(stagingDir);
  }

  const results: PlatformExport[] = [];
  for (const platform of wanted) {
    const outDir = join(outRoot, platform);
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const file = join(outDir, exportFileName(platform, info.executableName));
    const started = Date.now();
    const base: PlatformExport = { platform, ok: false, log: '', outDir, warnings: [] };
    const push = (r: PlatformExport): void => void results.push({ ...r, durationMs: Date.now() - started });
    const res = await run({
      command: godot,
      args: ['--headless', '--path', stagingDir, info.debug ? '--export-debug' : '--export-release', platform, file],
    });
    base.log = res.output;
    if (res.code !== 0 || !existsSync(file)) {
      const missing = MISSING_REQUIREMENT.test(res.output);
      push({
        ...base,
        code: missing ? 'B001' : 'B007',
        message: missing
          ? `Para gerar o jogo para ${platform} falta um requisito do Godot (templates de exportação ou, no Windows fora do Windows, o rcedit com Wine). As outras plataformas continuam.`
          : `A geração do jogo para ${platform} falhou. Veja os detalhes.`,
      });
      continue;
    }
    const signing = o.sign ? await o.sign(platform, outDir, info.executableName) : undefined;
    const archive = join(delivery, archiveFileName(platform, info.executableName, info.version, info.debug));
    try {
      await packageDelivery(platform, outDir, archive, info.executableName);
    } catch (e) {
      push({ ...base, code: 'B007', message: `A entrega para ${platform} não pôde ser montada: ${(e as Error).message}` });
      continue;
    }
    const bytes = (await stat(archive)).size;
    const warnings: PlatformExport['warnings'] = [];
    if (platform !== 'web' && platform !== 'linux' && !signing?.signed) {
      warnings.push({ code: 'B010', message: `O jogo para ${platform} não foi assinado${signing?.message ? ` (${signing.message})` : ''}. Os jogadores verão um alerta de segurança ao abrir.` });
    }
    if (platform === 'web') {
      const total = (await filesOf(outDir)).reduce((n, f) => n + f.data.length, 0);
      if (total > WEB_SIZE_WARNING_BYTES) {
        warnings.push({
          code: 'B016',
          message: `O jogo para Web ficou com ${(total / 1048576).toFixed(0)} MB. Acima de 100 MB o carregamento pode ser lento; considere build.textures "lossy" e menos idiomas em build.locales.`,
        });
      }
    }
    push({ ...base, ok: true, archive, archiveBytes: bytes, warnings, signed: Boolean(signing?.signed) });
  }
  return results;
}
