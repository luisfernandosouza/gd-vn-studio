/**
 * `vnstudio build` (Build System §3, §9, §11, §13; tarefa M5-11): o pipeline inteiro num comando.
 * Validação → dependências → compilação → staging → verificação → export por plataforma → assinatura → manifesto e relatório.
 * O Studio usa este mesmo motor (BS §1, princípio 5).
 */
import { existsSync, statfsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compileProject, loadProject } from '../bundle/index.js';
import type { Edition } from '../bundle/input.js';
import { validateProject } from '../validate/index.js';
import { AssetCache } from './assets.js';
import { PINNED_GODOT } from './godot-project.js';
import { ProtectionError } from './protection.js';
import { defaultTemplateDirs, makeBuildId, stageBuild, StagingError, type StageResult } from './staging.js';
import { ExportError, exportPlatforms, importStaging, spawnRunner, type ExportRunner, type PlatformExport } from './export.js';
import { normalizePlatforms, PLATFORMS, type Platform } from './export-presets.js';
import { buildManifest, formatReport, manifestIssues, type BuildManifest } from './manifest.js';
import { signOutput } from './signing.js';
import { systemVault, type SecretVault } from './vault.js';
import { resolvePlugins } from './cli.js';
import { DependencyError, issue, type DependencyIssue } from '../plugins/errors.js';
import type { PreparedPlugin } from '../plugins/dependencies.js';
import { extractEntries, readZip, ZipFormatError } from '../plugins/zip.js';

/** Códigos de saída (BS §11). */
export const EXIT = { ok: 0, validation: 1, prerequisite: 2, platform: 3, internal: 4 } as const;

export interface BuildOptions {
  projectDir: string;
  /** Padrão: `build.platforms` do projeto. */
  platforms?: readonly Platform[];
  /** Pasta de saída (BS §9.1). Padrão: `<Documentos>/VN Studio Builds/<project_id>/<versão>/`. */
  outDir?: string;
  debug?: boolean;
  keepStaging?: boolean;
  offline?: boolean;
  /** `--trust-plugins`: roda plugins não revisados sem a confirmação desta máquina (SDK §4.3). */
  trustPlugins?: boolean;
  newSaveKey?: boolean;
  edition?: Edition;
  /** Executável do Godot (padrão: `godot` no PATH). */
  godot?: string;
  pckTemplatesDir?: string;
  /** Pasta de trabalho (staging e `out/`). Padrão: `~/.vnstudio/builds/<project_id>/<build_id>/`. */
  workDir?: string;
  /** Plugins em pastas, no lugar do lock (desenvolvimento e testes). */
  pluginDirs?: string[];
  /** Escreve uma linha de progresso; padrão: nada. */
  log?: (line: string) => void;
  /** Para testes. */
  run?: ExportRunner;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  /** Cofre do sistema (chaves de saves e perfis de assinatura); padrão: o cofre do SO. Testes passam um em memória. */
  vault?: SecretVault;
  /** Bytes livres no disco da pasta de trabalho; padrão: `statfs`. */
  freeBytes?: (dir: string) => number;
  assetCache?: AssetCache | false;
  /** Template do runtime; padrão: o do monorepo (testes usam um mínimo). */
  template?: { runtimeDir: string; sdkDir: string };
}

export interface BuildResult {
  exitCode: number;
  /** Ausente quando o build parou antes do export. */
  manifest?: BuildManifest;
  manifestPath?: string;
  report: string;
  /** Código `B0xx` ou mensagem de uso quando o build parou. */
  error?: string;
  exports: PlatformExport[];
  stage?: StageResult;
}

/** Pasta de saída padrão (BS §9.1). */
export function defaultOutDir(projectId: string, version: string): string {
  return join(homedir(), 'Documents', 'VN Studio Builds', projectId, version);
}

/** Estimativa do §3.1 passo 3: assets × 3 mais 500 MB por plataforma. */
export async function estimateBytes(projectDir: string, platformCount: number): Promise<number> {
  let assets = 0;
  const dir = join(projectDir, 'assets');
  if (existsSync(dir)) {
    for (const d of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (d.isFile()) assets += (await stat(join(d.parentPath, d.name))).size;
    }
  }
  return assets * 3 + platformCount * 500 * 1024 * 1024;
}

const defaultFree = (dir: string): number => {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
};

function stop(exitCode: number, error: string, exports: PlatformExport[] = []): BuildResult {
  return { exitCode, error, report: `${error}\n`, exports };
}

/**
 * Pastas com o `plugin.json` de cada plugin do lock, para a validação e a compilação (BS §3.1, §5): o embutido e o
 * vínculo já têm pasta; o pacote do catálogo, do GitHub ou do repositório é aberto numa pasta temporária.
 */
async function pluginFolders(plugins: PreparedPlugin[], tmpRoot: string): Promise<string[]> {
  const dirs: string[] = [];
  for (const p of plugins) {
    if (p.folder) {
      dirs.push(p.folder);
      continue;
    }
    if (!p.package) continue;
    const dst = join(tmpRoot, p.id);
    try {
      await extractEntries(readZip(p.package), dst);
    } catch (err) {
      if (!(err instanceof ZipFormatError)) throw err;
      throw new DependencyError([
        issue('bad-package', `O pacote do plugin ${p.id} ${p.version} foi recusado: ${err.message}.`, { plugin: p.id, version: p.version }),
      ]);
    }
    dirs.push(dst);
  }
  return dirs;
}

export async function runBuildPipeline(o: BuildOptions): Promise<BuildResult> {
  const log = o.log ?? (() => {});
  const projectDir = resolve(o.projectDir);
  const now = o.now ?? new Date();
  const pluginTmp = await mkdtemp(join(tmpdir(), 'vnstudio-plugins-'));
  try {
    // 3. Dependências (BS §3.2) vêm antes da validação: o validador precisa do `plugin.json` de cada plugin do lock
    // para saber que minijogos e telas eles oferecem (P002, P020, U001).
    log('conferindo os plugins do lock');
    const deps = await resolvePlugins(projectDir, o.pluginDirs ?? [], o.offline ?? false, o.trustPlugins ?? false);
    let folders: string[];
    try {
      folders = await pluginFolders(deps.plugins, pluginTmp);
    } catch (err) {
      if (err instanceof DependencyError) return stop(EXIT.prerequisite, err.message);
      throw err;
    }
    // Problema de dependência primeiro: sem o `plugin.json`, o validador acusaria só "minijogo que nenhum plugin oferece".
    const blocking = deps.issues.filter((i: DependencyIssue) => i.code !== 'B015');
    if (blocking.length) return stop(EXIT.prerequisite, blocking.map((i) => `${i.code ?? ''} ${i.message}`.trim()).join('\n'));
    // 1. Preparação (BS §3.1)
    log('validando o projeto');
    const { errors } = validateProject(projectDir, [...(o.pluginDirs ?? []), ...folders], { export: true });
    if (errors.length) return stop(EXIT.validation, errors.map((d) => `${d.code} ${d.where}: ${d.message}${d.code === 'P022' || d.code === 'P023' ? ` (${d.detail})` : ''}`).join('\n'));
    const projectJson = JSON.parse(await readFile(join(projectDir, 'project.json'), 'utf8')) as Record<string, unknown>;
    const build = (projectJson.build ?? {}) as Record<string, unknown>;
    let platforms: Platform[];
    try {
      platforms = normalizePlatforms(o.platforms ?? (Array.isArray(build.platforms) ? build.platforms : undefined));
    } catch (e) {
      return stop(EXIT.prerequisite, (e as Error).message);
    }
    const projectId = String(projectJson.id);
    const version = String(projectJson.version);

    const work = o.workDir ?? join(homedir(), '.vnstudio', 'builds', projectId);
    await mkdir(work, { recursive: true });
    const need = await estimateBytes(projectDir, platforms.length);
    const free = (o.freeBytes ?? defaultFree)(work);
    if (free < need) {
      return stop(EXIT.prerequisite, `B013 Não há espaço suficiente no disco. São necessários cerca de ${Math.ceil(need / 1048576)} MB (livres: ${Math.floor(free / 1048576)} MB).`);
    }

    const warnings = deps.issues.map((i) => `${i.code ?? ''} ${i.message}`.trim());

    // 2 e 4. Compilação e staging
    log('compilando o bundle e montando o staging');
    const compiled = compileProject(loadProject(projectDir, { pluginDirs: folders }), o.edition ? { edition: o.edition } : {});
    const buildId = makeBuildId(now, compiled.bundle.content_hash);
    const buildDir = o.workDir ?? join(work, buildId);
    const stagingDir = join(buildDir, 'staging');
    const exportDir = join(buildDir, 'out');
    const cache = o.assetCache ?? AssetCache.forProject(projectId, PINNED_GODOT);
    const edition: Edition = o.edition ?? (((compiled.bundle.project as unknown as { content_filter?: { edition?: string } }).content_filter?.edition === 'censored') ? 'censored' : 'standard');
    const stage = await stageBuild({
      projectDir, compiled, plugins: deps.plugins, stagingDir, now, platforms,
      ...(cache ? { assetCache: cache } : {}),
      ...(o.template ?? defaultTemplateDirs()),
      type: o.debug ? 'debug' : 'release',
      newSaveKey: o.newSaveKey ?? false,
      ...(o.pckTemplatesDir ? { pckTemplatesDir: o.pckTemplatesDir } : {}),
      ...(o.env ? { env: o.env } : {}),
      ...(o.vault ? { vault: o.vault } : {}),
    });
    warnings.push(...stage.warnings);
    if (stage.updateSaveKeyId) {
      warnings.push(`grave build.protection.save_key_id = "${stage.saveKeyId}" no project.json e envie ao Git (BS §8.1); sem isso, outra máquina geraria outra chave`);
    }

    const run = o.run ?? spawnRunner;
    const godot = o.godot ?? 'godot';
    // 6. Import (BS §3): antes da verificação, que carrega os recursos pelo Godot.
    log('importando os recursos no Godot');
    try {
      await importStaging(stagingDir, godot, run);
    } catch (e) {
      if (e instanceof ExportError) return { ...stop(EXIT.platform, e.message), stage };
      throw e;
    }
    if (cache) await cache.save(stagingDir);
    // 7. Verificação (BS §12): o `--vn-selfcheck` só existe no runtime de debug.
    if (stage.type === 'debug') {
      log('verificando o jogo no staging (--vn-selfcheck)');
      const check = await run({ command: godot, args: ['--headless', '--path', stagingDir, '--', '--vn-selfcheck'], timeoutMs: 90_000 });
      if (check.code !== 0) return { ...stop(EXIT.platform, `B006 O jogo não conseguiu iniciar na verificação final.\n${check.output.split('\n').slice(-20).join('\n')}`), stage };
    } else {
      warnings.push('verificação --vn-selfcheck ignorada: o runtime de release não a inclui (BS §12); use --debug para rodá-la');
    }

    // 6, 8 e 9. Import, export, assinatura e entrega
    const outRoot = o.outDir ? resolve(o.outDir) : defaultOutDir(projectId, version);
    await mkdir(outRoot, { recursive: true });
    const title = String(((compiled.locales[String(compiled.bundle.project.default_locale)] as unknown as { strings?: Record<string, string> } | undefined)?.strings ?? {})['project/title'] ?? compiled.bundle.project.title);
    log(`exportando ${platforms.join(', ')}`);
    let exports: PlatformExport[];
    try {
      exports = await exportPlatforms({
        stagingDir, platforms, outDir: exportDir, deliveryDir: outRoot, godot, run, alreadyImported: true, assetCache: false,
        sign: (p, dir, exe) => signOutput(p, dir, exe, title, { ...(o.env ? { env: o.env } : {}), run, profiles: signingProfiles(build), vault: o.vault ?? systemVault }),
      });
    } catch (e) {
      if (e instanceof ExportError) return { ...stop(e.stage === 'import' ? EXIT.platform : EXIT.prerequisite, e.message), stage };
      throw e;
    }

    const manifest = await buildManifest({
      stage, edition, plugins: deps.plugins, exports, warnings, now,
      project: { id: projectId, version, locales: (projectJson.locales as string[] | undefined) ?? [String(projectJson.default_locale)] },
      protection: (build.protection ?? {}) as { encrypt_pck?: unknown; save_tamper?: unknown },
    });
    const issues = manifestIssues(manifest);
    if (issues.length) return { ...stop(EXIT.internal, `o manifesto gerado não confere com o schema:\n${issues.join('\n')}`, exports), stage };

    const manifestPath = join(outRoot, 'build-manifest.json');
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    const report = formatReport(manifest, exports);
    await writeFile(join(outRoot, 'build-report.txt'), report, 'utf8');
    if (!o.keepStaging && !o.workDir) await rm(buildDir, { recursive: true, force: true });

    const failed = exports.filter((e) => !e.ok);
    const exitCode = failed.some((e) => e.code === 'B007') ? EXIT.platform : failed.length ? EXIT.prerequisite : EXIT.ok;
    return { exitCode, manifest, manifestPath, report, exports, stage };
  } catch (err) {
    if (err instanceof ProtectionError) return stop(EXIT.prerequisite, err.message);
    if (err instanceof StagingError) return stop(err.code === 'B005' ? EXIT.validation : EXIT.prerequisite, err.message);
    return stop(EXIT.internal, `erro interno: ${(err as Error).stack ?? String(err)}`);
  } finally {
    await rm(pluginTmp, { recursive: true, force: true });
  }
}

export { PLATFORMS };

/** `build.signing` do `project.json`: o nome do perfil de cada plataforma (as credenciais ficam no cofre). */
function signingProfiles(build: Record<string, unknown>): { windows?: string; macos?: string } {
  const s = (build.signing ?? {}) as { windows?: unknown; macos?: unknown };
  return {
    ...(typeof s.windows === 'string' && s.windows ? { windows: s.windows } : {}),
    ...(typeof s.macos === 'string' && s.macos ? { macos: s.macos } : {}),
  };
}
