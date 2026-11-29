/**
 * Build Staging (Build System §4, tarefa M5-06): monta a pasta do projeto Godot que o export usa, a
 * partir do template do runtime, do bundle compilado e dos plugins do lock. O projeto original nunca
 * é modificado (BS §1); tudo acontece na pasta de staging.
 *
 * Escolhas onde a spec é omissa (BS §4.2 não diz como o bundle fica antes do M5-03):
 * - o bundle entra na forma canônica em JSON (`bundle.json`, `locales/<idioma>.json`, `plugins.json`,
 *   `licenses.json`), que o runtime de debug lê (RT §2.1). O build de `release` grava só os `.vnb`
 *   (Zstandard + AES, M5-03) cifrados com uma `CONTENT_KEY` nova e leva a `SAVE_KEY` do projeto (BS §8.1,
 *   M5-10); o de debug nunca leva a `SAVE_KEY` real (BS §11.1). `CONTENT_HASHES` traz o hash do JSON
 *   canônico de cada `.vnb`, como o §8.2 pede;
 * - sem `autoload/*`: o runtime monta os módulos pela cena `boot.tscn` e não tem scripts de autoload.
 */
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hex, sha256, sri } from '../bundle/hash.js';
import { canonicalize } from '../bundle/jcs.js';
import type { JsonObject } from '../bundle/jcs.js';
import type { CompiledBundle } from '../bundle/compile.js';
import type { PreparedPlugin } from '../plugins/dependencies.js';
import { readZip } from '../plugins/zip.js';
import { satisfies } from '../validate/semver.js';
import { ASSET_ROOT, AssetCache, ffmpegAvailable, planAssets, processAssets, pruneBundle, selectAssets } from './assets.js';
import type { Converter } from './assets.js';
import { generateContentKey, writeVnbBundle } from '../bundle/vnb.js';
import { generateBuildConfig } from './build-config.js';
import { executableNameOf, generateExportPresets, normalizePlatforms, type Platform } from './export-presets.js';
import { generateProjectGodot, PINNED_GODOT } from './godot-project.js';
import { resolvePckEncryption, resolveSaveKey, type PckEncryption } from './protection.js';
import { decodePng, makeIco, makeIcns } from './icons.js';
import { systemVault, type SecretVault } from './vault.js';

/** Versão do runtime que esta CLI monta (o runtime 1.0, BS §2.1). */
export const RUNTIME_VERSION = '1.0.0';


/** Erro de uma etapa do staging, com o código `B0xx` do BS §13. */
export class StagingError extends Error {
  constructor(
    readonly code: 'B005' | 'B014' | 'B018' | 'template' | 'unsupported',
    message: string,
  ) {
    super(code === 'template' || code === 'unsupported' ? message : `${code}: ${message}`);
    this.name = 'StagingError';
  }
}

export interface StageOptions {
  /** Pasta do projeto de jogo (somente leitura). */
  projectDir: string;
  compiled: CompiledBundle;
  /** Plugins do lock já conferidos (BS §3.2), de `prepareDependencies`. */
  plugins: PreparedPlugin[];
  /** Pasta `runtime/` do template (`project.godot`, `vn_runtime/`). */
  runtimeDir: string;
  /** Pasta com `addons/vn_runtime_sdk/` (no monorepo, `sdk/runtime/`). */
  sdkDir: string;
  /** Pasta do staging. Padrão: `~/.vnstudio/builds/<project_id>/<build_id>/staging` (BS §4.1). */
  stagingDir?: string;
  /** `debug` (padrão) ou `release` (`.vnb` cifrado, `SAVE_KEY` do projeto, BS §8). */
  type?: 'debug' | 'release';
  /** Cofre das chaves (release). Padrão: o do sistema operacional. */
  vault?: SecretVault;
  /** Ambiente com `VNSTUDIO_SAVE_KEY` e `VNSTUDIO_PCK_KEY`. Padrão: `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** `--new-save-key` (BS §8.1): gera chave de saves nova mesmo com `save_key_id`. */
  newSaveKey?: boolean;
  /** Pasta dos templates de exportação compilados com a chave do PCK (BS §8.4), por máquina. */
  pckTemplatesDir?: string;
  /** Plataformas do `export_presets.cfg` (BS §7). Padrão: `build.platforms`; ausente, as quatro do v1. */
  platforms?: readonly Platform[];
  /** Windows: gravar versão, empresa e ícone no `.exe` (precisa do `rcedit`/Wine fora do Windows). Padrão: só no Windows. */
  modifyWindowsResources?: boolean;
  /** Gerar `.ico` e `.icns` do `build.icon` para o Windows e o macOS (BS §7.1). Padrão: sim. */
  generateIcons?: boolean;
  /** Para o `build_id` e testes reprodutíveis. */
  now?: Date;
  runtimeVersion?: string;
  godotVersion?: string;
  /** Cache de conversões e de import (BS §6.3). Sem ele nada é guardado entre builds. */
  assetCache?: AssetCache;
  /** Conversor de WAV para OGG (padrão: `ffmpeg`). */
  convert?: Converter;
  /** Se o conversor está disponível (padrão: testa o `ffmpeg`). Sem ele os WAV ficam como estão. */
  canConvert?: boolean;
}

export interface StageResult {
  buildId: string;
  contentHash: string;
  stagingDir: string;
  /** Hash do JSON canônico de cada arquivo do bundle, como em `CONTENT_HASHES`. */
  contentHashes: Record<string, string>;
  /** Avisos do processamento de assets (B008, B009 e afins), no formato do BS §13. */
  warnings: string[];
  /** Assets registrados e sem uso, que ficaram de fora (B008). */
  unusedAssets: string[];
  type: 'debug' | 'release';
  /** Impressão digital da chave de saves usada (só em release; vai para o manifesto, BS §9.2). */
  saveKeyId?: string;
  /** O `build.protection.save_key_id` do `project.json` precisa ser gravado ou atualizado (o Studio faz; a CLI avisa). */
  updateSaveKeyId?: boolean;
  /** Plataformas com preset no `export_presets.cfg`. */
  platforms: Platform[];
  /** Criptografia do PCK pedida e com os pré-requisitos em ordem (o preset a liga, BS §8.4). */
  pck?: PckEncryption;
}

/** `AAAAMMDD-HHMMSS` em UTC. */
export function buildTimestamp(d: Date): string {
  return d.toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-');
}

/** `<AAAAMMDD-HHMMSS>-<8 hex do SHA-256 do bundle.json canônico>` (BS §4.1). */
export function makeBuildId(now: Date, contentHash: string): string {
  const raw = base64Decode(contentHash.replace(/^sha256-/, ''));
  return `${buildTimestamp(now)}-${hex(raw).slice(0, 8)}`;
}

function base64Decode(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

/** Pastas do template no monorepo, achadas subindo a partir deste módulo (vale para `src/` e `dist/`). */
export function defaultTemplateDirs(): { runtimeDir: string; sdkDir: string } {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, 'runtime', 'project.godot')) && existsSync(join(dir, 'sdk', 'runtime', 'addons'))) {
      return { runtimeDir: join(dir, 'runtime'), sdkDir: join(dir, 'sdk', 'runtime') };
    }
    const up = dirname(dir);
    if (up === dir) throw new Error('não achei o template do runtime (runtime/ e sdk/runtime/); passe runtimeDir e sdkDir');
    dir = up;
  }
}

export function defaultStagingDir(projectId: string, buildId: string): string {
  return join(homedir(), '.vnstudio', 'builds', projectId, buildId, 'staging');
}

/** O que do template do runtime não vai para o jogo (spec 09 §1.2): testes, docs e caches do Godot. */
function templateExcluded(rel: string): boolean {
  const parts = rel.split('/');
  return parts.includes('tests') || parts.includes('.godot') || (parts.at(-1) ?? '').endsWith('.md');
}

async function copyTree(src: string, dst: string, excluded: (rel: string) => boolean): Promise<void> {
  await cp(src, dst, {
    recursive: true,
    filter: (s) => !excluded(relative(src, s).split(sep).join('/')),
  });
}

/** Do pacote ou da pasta de um plugin entram só `plugin.json`, `LICENSE` e `runtime/` (BS §4.5). */
export function pluginIncluded(rel: string): boolean {
  return rel === 'plugin.json' || rel === 'LICENSE' || rel.startsWith('runtime/');
}

async function stagePlugin(p: PreparedPlugin, dst: string): Promise<void> {
  await rm(dst, { recursive: true, force: true });
  if (p.package) {
    let n = 0;
    for (const e of readZip(p.package)) {
      if (!pluginIncluded(e.path)) continue;
      const target = join(dst, ...e.path.split('/'));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, e.data);
      n++;
    }
    if (n === 0) throw new StagingError('template', `o pacote do plugin ${p.id} não tem plugin.json`);
    return;
  }
  if (!p.folder) throw new StagingError('template', `o plugin ${p.id} não tem pacote nem pasta`);
  const files = (await readdir(p.folder, { recursive: true, withFileTypes: true })).filter((d) => d.isFile());
  for (const f of files) {
    const rel = relative(p.folder, join(f.parentPath, f.name)).split(sep).join('/');
    if (!pluginIncluded(rel)) continue;
    const target = join(dst, ...rel.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(f.parentPath, f.name), target);
  }
}

const obj = (v: unknown): JsonObject => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : {});

/** B014: o runtime e o Godot que o Studio traz precisam servir ao projeto (BS §2.1). */
export function checkEngineConstraints(project: JsonObject, runtimeVersion: string, godotVersion: string): void {
  const rt = obj(project.runtime);
  if (typeof rt.min_version === 'string' && !satisfies(runtimeVersion, `>=${rt.min_version}`)) {
    throw new StagingError('B014', `o projeto pede o runtime ${rt.min_version} ou maior, e este Studio traz o ${runtimeVersion}`);
  }
  if (typeof rt.godot === 'string' && !satisfies(godotVersion, rt.godot)) {
    throw new StagingError('B014', `o projeto aceita o Godot ${rt.godot}, e o runtime fixa o ${godotVersion}`);
  }
}

/** `build.protection.save_tamper` (BS §8.3); padrão `flag`. */
function tamperPolicy(v: unknown): 'ignore' | 'flag' | 'reject' {
  return v === 'ignore' || v === 'reject' ? v : 'flag';
}

/** Nomes que o Godot espera de um template em `export_templates/<versão>/` (guia dos templates com criptografia, passo 2). */
export function pckTemplatePaths(dir: string): Record<Platform, string> {
  return {
    windows: join(dir, 'windows_release_x86_64.exe'),
    linux: join(dir, 'linux_release.x86_64'),
    macos: join(dir, 'macos.zip'),
    web: join(dir, 'web_nothreads_release.zip'),
  };
}

export async function stageBuild(o: StageOptions): Promise<StageResult> {
  const type = o.type ?? 'debug';
  const runtimeVersion = o.runtimeVersion ?? RUNTIME_VERSION;
  const godotVersion = o.godotVersion ?? PINNED_GODOT;
  const project = o.compiled.bundle.project as unknown as JsonObject;
  checkEngineConstraints(project, runtimeVersion, godotVersion);

  // `build` (ícone, splash, texturas, proteção) não vai para o bundle: lê-se do project.json do projeto.
  const build = obj(obj(JSON.parse(await readFile(join(o.projectDir, 'project.json'), 'utf8'))).build);
  const protection = obj(build.protection);

  // Preparação (BS §3.1 passo 4): a chave de saves é resolvida antes de tocar no disco; B017 para o build.
  const vault = o.vault ?? systemVault;
  let saveKey: Awaited<ReturnType<typeof resolveSaveKey>> | undefined;
  let pck: PckEncryption | undefined;
  if (type === 'release') {
    saveKey = await resolveSaveKey({
      projectId: String(project.id),
      saveKeyId: typeof protection.save_key_id === 'string' ? protection.save_key_id : undefined,
      newSaveKey: o.newSaveKey ?? false,
      vault,
      ...(o.env ? { env: o.env } : {}),
    });
    if (protection.encrypt_pck === true) {
      pck = await resolvePckEncryption({ projectId: String(project.id), templatesDir: o.pckTemplatesDir, vault, ...(o.env ? { env: o.env } : {}) });
    }
  }

  // Assets (BS §6.1, §6.2): só os usados, com WAV de música e voz convertido; o bundle que vai para o jogo é o podado.
  const censored = obj(project.content_filter).edition === 'censored';
  const selection = selectAssets(o.compiled.bundle as unknown as JsonObject, [build.icon, build.splash].filter((x): x is string => typeof x === 'string'));
  const canConvert = o.canConvert ?? (await ffmpegAvailable());
  const plans = planAssets(o.compiled.bundle as unknown as JsonObject, selection.keep, canConvert).filter(
    (p) => !(censored && obj(obj((o.compiled.bundle.assets as unknown as JsonObject)[p.id]).censored).hide),
  );
  for (const p of plans) {
    if (p.from.split('/').includes('..')) throw new StagingError('B018', `o pacote do jogo aponta para um arquivo fora dele (${ASSET_ROOT}${p.from})`);
    const src = join(o.projectDir, 'assets', ...p.from.split('/'));
    if (!existsSync(src)) throw new StagingError('B005', `o arquivo ${p.from} não pôde ser lido (não existe em ${src})`);
  }
  const compiled = pruneBundle(o.compiled, selection.keep, plans);
  const { bundle, locales, plugins, licenses } = compiled;

  const contentHash = bundle.content_hash;
  const buildId = makeBuildId(o.now ?? new Date(), contentHash);
  const staging = o.stagingDir ?? defaultStagingDir(String(project.id), buildId);

  const templateProject = join(o.runtimeDir, 'project.godot');
  const runtimeSrc = join(o.runtimeDir, 'vn_runtime');
  const sdkSrc = join(o.sdkDir, 'addons', 'vn_runtime_sdk');
  for (const [p, what] of [
    [templateProject, 'project.godot do runtime'],
    [join(runtimeSrc, 'boot.tscn'), 'vn_runtime/boot.tscn'],
    [join(runtimeSrc, 'presets'), 'vn_runtime/presets (rode docs/specs/tools/sync_generated_copies.py runtime)'],
    [sdkSrc, 'addons/vn_runtime_sdk'],
  ] as const) {
    if (!existsSync(p)) throw new StagingError('template', `o template do runtime está incompleto: falta ${what} em ${p}`);
  }

  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });

  await copyTree(runtimeSrc, join(staging, 'vn_runtime'), templateExcluded);
  await copyTree(sdkSrc, join(staging, 'addons', 'vn_runtime_sdk'), templateExcluded);

  // Conteúdo: forma canônica do bundle + assets + manifesto resumido.
  const content = join(staging, 'vn_content');
  await mkdir(join(content, 'locales'), { recursive: true });
  const bundleText = canonicalize(bundle);
  const release = type === 'release';
  const contentKey = release ? generateContentKey() : null;
  const files: Record<string, string> = {
    'bundle.json': bundleText,
    'plugins.json': canonicalize(plugins),
    'licenses.json': canonicalize(licenses),
  };
  const contentHashes: Record<string, string> = {
    'narrative.vnb': sri(sha256(new TextEncoder().encode(bundleText))),
    'plugins.vnb': sri(sha256(new TextEncoder().encode(files['plugins.json']!))),
    'licenses.vnb': sri(sha256(new TextEncoder().encode(files['licenses.json']!))),
  };
  for (const [lang, doc] of Object.entries(locales)) {
    const text = canonicalize(doc);
    files[`locales/${lang}.json`] = text;
    contentHashes[`locales/${lang}.vnb`] = sri(sha256(new TextEncoder().encode(text)));
  }
  if (release) {
    // Só `.vnb` em release: o JSON canônico não fica no pacote (BS §5.2).
    Object.assign(contentHashes, writeVnbBundle(content, compiled, { key: contentKey }));
  } else {
    for (const [name, text] of Object.entries(files)) await writeFile(join(content, ...name.split('/')), text, 'utf8');
  }
  const processed = await processAssets({
    projectDir: o.projectDir,
    stagingDir: staging,
    outDir: join(content, 'assets'),
    plans,
    textures: build.textures === 'lossy' ? 'lossy' : 'lossless',
    assets: bundle.assets as unknown as JsonObject,
    ...(o.assetCache ? { cache: o.assetCache } : {}),
    ...(o.convert ? { convert: o.convert } : {}),
  });
  await o.assetCache?.restore(staging);
  await writeFile(
    join(content, 'build.json'),
    canonicalize({
      build_id: buildId,
      version: project.version,
      content_hash: contentHash,
      runtime: runtimeVersion,
      godot: godotVersion,
    }),
    'utf8',
  );

  // Plugins (BS §4.5), um por plugin do lock.
  for (const p of o.plugins) await stagePlugin(p, join(staging, 'vn_plugins', p.namespace));

  // build_config.gd e project.godot, gerados.
  await writeFile(
    join(staging, 'vn_runtime', 'build_config.gd'),
    generateBuildConfig({
      buildId,
      contentHash,
      contentHashes,
      runtimeVersion,
      debug: !release,
      // Debug não leva a chave real (BS §11.1): o runtime usa a chave fixa de debug.
      ...(release && contentKey && saveKey
        ? { contentKey: Buffer.from(contentKey).toString('base64'), saveKey: Buffer.from(saveKey.key).toString('base64') }
        : {}),
      saveTamperPolicy: release ? tamperPolicy(protection.save_tamper) : 'flag', // debug força flag (BS §11.1)
    }),
    'utf8',
  );

  const defaultLocale = String(project.default_locale);
  const strings = obj(obj(locales[defaultLocale]).strings);
  const assetPath = (id: unknown): string | undefined => {
    const a = typeof id === 'string' ? obj((bundle.assets as unknown as JsonObject)[id]) : undefined;
    return a && typeof a.path === 'string' ? a.path : undefined;
  };
  const colors = obj(obj(bundle.theme).colors);
  const godotProject = generateProjectGodot({
    project,
    title: typeof strings['project/title'] === 'string' ? (strings['project/title'] as string) : String(project.title),
    template: await readFile(templateProject, 'utf8'),
    iconPath: assetPath(build.icon),
    splashPath: assetPath(build.splash),
    backgroundColor: typeof colors.background === 'string' ? colors.background : undefined,
  });
  await writeFile(join(staging, 'project.godot'), godotProject, 'utf8');

  const warnings = [
    ...selection.unused.map((id) => `B008 asset ${id} não é usado e ficou de fora do jogo`),
    ...processed.warnings,
  ];

  // export_presets.cfg (BS §7): um preset por plataforma; a criptografia do PCK só liga com os templates e a chave em ordem.
  const title = typeof strings['project/title'] === 'string' ? (strings['project/title'] as string) : String(project.title);
  const platforms = normalizePlatforms(o.platforms ?? (Array.isArray(build.platforms) ? build.platforms : undefined));
  const icons: { windows?: string; macos?: string } = {};
  const iconAsset = assetPath(build.icon);
  if (iconAsset && o.generateIcons !== false && (platforms.includes('windows') || platforms.includes('macos'))) {
    const rel = iconAsset.startsWith(ASSET_ROOT) ? iconAsset.slice(ASSET_ROOT.length) : undefined;
    const file = rel ? join(o.projectDir, 'assets', ...rel.split('/')) : undefined;
    const img = file && file.toLowerCase().endsWith('.png') && existsSync(file) ? decodePng(await readFile(file)) : undefined;
    if (img) {
      await mkdir(join(staging, 'export_icons'), { recursive: true });
      if (platforms.includes('windows')) {
        await writeFile(join(staging, 'export_icons', 'icon.ico'), makeIco(img));
        icons.windows = 'res://export_icons/icon.ico';
      }
      if (platforms.includes('macos')) {
        await writeFile(join(staging, 'export_icons', 'icon.icns'), makeIcns(img));
        icons.macos = 'res://export_icons/icon.icns';
      }
    } else {
      warnings.push(`o ícone ${iconAsset} não é um PNG de 8 bits: o .ico e o .icns não foram gerados e o Godot usa o ícone do project.godot`);
    }
  }
  await writeFile(
    join(staging, 'export_presets.cfg'),
    generateExportPresets({
      platforms,
      executableName: executableNameOf(build, title),
      title,
      version: String(project.version),
      projectId: String(project.id),
      company: typeof build.company === 'string' ? build.company : undefined,
      encryptionKey: pck?.key,
      customTemplates: pck ? pckTemplatePaths(pck.templatesDir) : undefined,
      icons,
      modifyWindowsResources: o.modifyWindowsResources ?? process.platform === 'win32',
    }),
    'utf8',
  );

  return {
    buildId,
    contentHash,
    stagingDir: staging,
    contentHashes,
    warnings,
    unusedAssets: selection.unused,
    type,
    platforms,
    ...(saveKey ? { saveKeyId: saveKey.keyId, updateSaveKeyId: saveKey.updateProjectKeyId } : {}),
    ...(pck ? { pck } : {}),
  };
}
