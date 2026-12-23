/** `vnstudio stage <projeto> --out <pasta> [--plugin <pasta>...]`: monta o Build Staging (BS §4) e para aí. */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { PluginLock, ProjectPlugins } from '@vnstudio/plugin-schema';
import { dirname, join, resolve } from 'node:path';
import { compileProject, loadProject } from '../bundle/index.js';
import { PluginCache } from '../plugins/cache.js';
import { githubTokenProvider } from '../plugins/credentials.js';
import { LOCK_FILE, prepareDependencies, readLocks, type PreparedPlugin } from '../plugins/dependencies.js';
import { machineId } from '../plugins/machine-id.js';
import { parseTrustFile, TRUST_FILE } from '../plugins/trust.js';
import { DependencyError, type DependencyIssue } from '../plugins/errors.js';
import { fetchGet } from '../plugins/http.js';
import { packPluginFolder } from '../plugins/pack.js';
import { validateProject } from '../validate/index.js';
import { PINNED_GODOT } from './godot-project.js';
import { AssetCache } from './assets.js';
import { ProtectionError } from './protection.js';
import { defaultTemplateDirs, stageBuild, StagingError } from './staging.js';
import { ExportError, exportPlatforms } from './export.js';
import { runBuildPipeline } from './build.js';
import { buildResultJson } from './result.js';
import { normalizePlatforms, type Platform } from './export-presets.js';
import type { Edition } from '../bundle/input.js';

export const STAGE_USAGE = `uso: vnstudio stage <pasta-do-projeto> --out <pasta-de-staging> [--offline] [--trust-plugins] [--edition standard|censored] [--platform windows,linux,macos,web] [--plugin <pasta>...]

  --plugin <pasta>   usa a pasta vn_plugins/<namespace>/ do plugin no lugar do lock (desenvolvimento e testes)
  --platform <lista> plataformas do export_presets.cfg (BS §7); o padrão é build.platforms
  --offline          não consulta o catálogo nem baixa nada; falta no cache é erro
  --trust-plugins  roda plugins não revisados sem a confirmação desta máquina (CI; SDK §4.3)
  --release          build de release: .vnb cifrado e chave de saves do projeto (BS §8); o padrão é debug
  --new-save-key     gera chave de saves nova mesmo com save_key_id (todos os saves dos jogadores aparecerão como modificados)
  --pck-templates <pasta>
                     templates compilados com a chave, para build.protection.encrypt_pck (BS §8.4)

A chave de saves vem do cofre do sistema (vnstudio/<project_id>/save-key) ou de VNSTUDIO_SAVE_KEY (base64); a do PCK, de VNSTUDIO_PCK_KEY (hex).
Sai com 0 ao montar o staging, 1 com erro de validação, 2 com dependência ausente, template incompleto ou chave ausente (B012, B017).`;

/** Plugins do build (BS §3.2): as pastas `--plugin` (desenvolvimento) ou o lock, conferido contra o cache. */
export async function resolvePlugins(
  projectDir: string,
  pluginDirs: string[],
  offline: boolean,
  trustPlugins = false,
): Promise<{ plugins: PreparedPlugin[]; issues: DependencyIssue[] }> {
  if (pluginDirs.length) {
    const plugins: PreparedPlugin[] = [];
    for (const dir of pluginDirs) {
      const manifest = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as { id: string; version: string; namespace: string };
      plugins.push({ id: manifest.id, version: manifest.version, namespace: manifest.namespace, trust: 'local', from: 'embedded', folder: dir, package: await packPluginFolder(dir) });
    }
    return { plugins, issues: [] };
  }
  // Projeto sem plugins pode não ter plugin-lock.json: lock vazio.
  let locks: { lock: PluginLock; localLock?: PluginLock };
  try {
    locks = existsSync(join(projectDir, LOCK_FILE)) ? await readLocks(projectDir) : { lock: { lock_version: 1, plugins: {} } };
  } catch (err) {
    if (err instanceof DependencyError) return { plugins: [], issues: err.issues };
    throw err;
  }
  const { lock, localLock } = locks;
  const plugins = await readFile(join(projectDir, 'plugins.json'), 'utf8')
    .then((t) => (JSON.parse(t) as ProjectPlugins).plugins)
    .catch(() => undefined);
  const report = await prepareDependencies({
    projectDir,
    lock,
    ...(plugins ? { project: plugins } : {}),
    ...(localLock ? { localLock } : {}),
    export: true,
    offline,
    cache: new PluginCache(),
    http: fetchGet,
    githubToken: githubTokenProvider(),
    trust: {
      confirmed: parseTrustFile(await readFile(join(projectDir, TRUST_FILE), 'utf8').catch(() => undefined)),
      machine: await machineId(),
      acceptUnconfirmed: trustPlugins,
    },
  });
  return { plugins: report.plugins, issues: report.issues };
}

export async function runStage(args: string[]): Promise<number> {
  const flags = { out: undefined as string | undefined, offline: false, edition: undefined as Edition | undefined, plugins: [] as string[], platforms: undefined as Platform[] | undefined, release: false, trustPlugins: false, newSaveKey: false, pckTemplates: undefined as string | undefined };
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--offline') flags.offline = true;
    else if (a === '--trust-plugins') flags.trustPlugins = true;
    else if (a === '--release') flags.release = true;
    else if (a === '--new-save-key') flags.newSaveKey = true;
    else if (a === '--pck-templates' && args[i + 1]) flags.pckTemplates = resolve(args[++i]!);
    else if (a === '--out' && args[i + 1]) flags.out = resolve(args[++i]!);
    else if (a === '--edition' && (args[i + 1] === 'standard' || args[i + 1] === 'censored')) flags.edition = args[++i] as Edition;
    else if (a === '--platform' && args[i + 1]) {
      try {
        flags.platforms = normalizePlatforms(args[++i]!.split(',').map((p) => p.trim()));
      } catch (e) {
        console.error((e as Error).message);
        return 2;
      }
    } else if (a === '--plugin' && args[i + 1]) flags.plugins.push(resolve(args[++i]!));
    else rest.push(a);
  }
  if (flags.newSaveKey && !flags.release) {
    console.error('--new-save-key só vale com --release');
    return 2;
  }
  if (rest.length !== 1 || !flags.out) {
    console.error(STAGE_USAGE);
    return 2;
  }
  const projectDir = resolve(rest[0]!);
  try {
    const { errors } = validateProject(projectDir, flags.plugins, { export: true });
    if (errors.length) {
      for (const d of errors) console.error(`${d.code} ${d.where}: ${d.message}`);
      return 1;
    }

    const deps = await resolvePlugins(projectDir, flags.plugins, flags.offline, flags.trustPlugins);
    for (const i of deps.issues) console.error(`${i.code ?? ''} ${i.message}`.trim());
    if (deps.issues.some((i) => i.code !== 'B015')) return 2;
    const prepared = deps.plugins;

    const compiled = compileProject(loadProject(projectDir, { pluginDirs: prepared.flatMap((p) => (p.folder ? [p.folder] : [])) }), flags.edition ? { edition: flags.edition } : {});
    const assetCache = AssetCache.forProject(String(compiled.bundle.project.id), PINNED_GODOT);
    const result = await stageBuild({ projectDir, compiled, plugins: prepared, stagingDir: flags.out, assetCache,
      ...defaultTemplateDirs(),
      type: flags.release ? 'release' : 'debug',
      newSaveKey: flags.newSaveKey,
      ...(flags.platforms ? { platforms: flags.platforms } : {}),
      ...(flags.pckTemplates ? { pckTemplatesDir: flags.pckTemplates } : {}),
    });
    for (const w of result.warnings) console.error(w);
    console.log(`staging ${result.type} ${result.buildId} em ${result.stagingDir}`);
    if (result.updateSaveKeyId) {
      console.warn(
        `aviso: grave build.protection.save_key_id = "${result.saveKeyId}" no project.json e envie ao Git (BS §8.1). ` +
          'Sem isso, outra máquina geraria uma chave diferente e os saves dos jogadores apareceriam como modificados.',
      );
    }
    return 0;
  } catch (err) {
    if (err instanceof ProtectionError) {
      console.error(err.message);
      return 2;
    }
    if (err instanceof StagingError) {
      console.error(err.message);
      return 2;
    }
    throw err;
  }
}

export const EXPORT_USAGE = `uso: vnstudio export <pasta-do-staging> [--platform windows,linux,macos,web] [--out <pasta>] [--delivery <pasta>] [--godot <executável>] [--debug]

Roda godot --headless --export-release uma vez por plataforma sobre o staging (vnstudio stage) e monta a entrega (BS §7.2):
<nome>-<versão>-windows.zip, -linux.tar.gz, -macos.zip e -web.zip.

  --platform <lista> plataformas a exportar; o padrão é todas as do export_presets.cfg do staging
  --out <pasta>      saída do export, uma pasta por plataforma; o padrão é out/ ao lado do staging (BS §4.1)
  --delivery <pasta> onde ficam as entregas; o padrão é <out>/dist
  --godot <caminho>  executável do Godot 4.7.2; o padrão é godot no PATH

O tipo do staging decide o export: staging de debug usa --export-debug e a entrega leva o sufixo -debug (BS §11.1); o de release (vnstudio stage --release), --export-release.

Falha em uma plataforma (B001, B007) não impede as outras. Sai com 0 se todas foram geradas, 3 se alguma falhou, 2 por uso errado.`;

export async function runExport(args: string[]): Promise<number> {
  const flags = { platforms: undefined as Platform[] | undefined, out: undefined as string | undefined, delivery: undefined as string | undefined, godot: undefined as string | undefined };
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--out' && args[i + 1]) flags.out = resolve(args[++i]!);
    else if (a === '--delivery' && args[i + 1]) flags.delivery = resolve(args[++i]!);
    else if (a === '--godot' && args[i + 1]) flags.godot = args[++i]!;
    else if (a === '--platform' && args[i + 1]) {
      try {
        flags.platforms = normalizePlatforms(args[++i]!.split(',').map((p) => p.trim()));
      } catch (e) {
        console.error((e as Error).message);
        return 2;
      }
    } else rest.push(a);
  }
  if (rest.length !== 1) {
    console.error(EXPORT_USAGE);
    return 2;
  }
  try {
    const results = await exportPlatforms({
      stagingDir: resolve(rest[0]!),
      ...(flags.platforms ? { platforms: flags.platforms } : {}),
      ...(flags.out ? { outDir: flags.out } : {}),
      ...(flags.delivery ? { deliveryDir: flags.delivery } : {}),
      ...(flags.godot ? { godot: flags.godot } : {}),
    });
    let failed = false;
    for (const r of results) {
      if (r.ok) {
        console.log(`${r.platform}: ${r.archive} (${(r.archiveBytes! / 1048576).toFixed(1)} MB)`);
        for (const w of r.warnings) console.warn(`aviso ${w.code}: ${w.message}`);
      } else {
        failed = true;
        console.error(`${r.platform}: ${r.code} ${r.message}`);
        console.error(r.log.split('\n').slice(-20).join('\n'));
      }
    }
    return failed ? 3 : 0;
  } catch (err) {
    if (err instanceof ExportError) {
      console.error(err.message);
      return err.stage === 'import' ? 3 : 2;
    }
    throw err;
  }
}

export const BUILD_USAGE = `uso: vnstudio build <pasta-do-projeto> [--platform windows,linux,macos,web] [--out <pasta>] [--debug] [--keep-staging] [--offline] [--trust-plugins] [--json] [--result-json <arquivo>] [--new-save-key] [--edition standard|censored] [--godot <executável>] [--pck-templates <pasta>]

Gera o jogo de um projeto: valida, confere os plugins do lock, compila o bundle, monta o staging, verifica, exporta cada plataforma,
assina (se houver perfil) e grava build-manifest.json e build-report.txt ao lado das entregas (BS §3, §9, §11).

  --platform <lista>   padrão: build.platforms do project.json
  --out <pasta>        padrão: <Documentos>/VN Studio Builds/<project_id>/<versão>/ (BS §9.1)
  --debug              build de debug (BS §11.1): .vnb sem cifra, chave de saves de debug, roda --vn-selfcheck; entrega com sufixo -debug
  --keep-staging       não apaga staging/ e out/ (em ~/.vnstudio/builds/<project_id>/<build_id>/) ao terminar
  --offline            não consulta catálogo nem baixa nada; falta no cache é erro
  --trust-plugins    roda plugins não revisados sem a confirmação desta máquina (CI; SDK §4.3)
  --json               imprime o manifesto em stdout ao terminar (o resto vai para stderr)
  --result-json <a>    grava em <a> o resultado completo (manifesto, falhas e duração por plataforma, logs); é o que o assistente do Studio lê
  --new-save-key       gera chave de saves nova mesmo com save_key_id (BS §8.1)
  --edition <e>        padrão: o do projeto (BS §5.4)
  --godot <caminho>    executável do Godot 4.7.2; o padrão é godot no PATH
  --pck-templates <p>  templates compilados com a chave, para build.protection.encrypt_pck (BS §8.4)

Assinatura: o perfil nomeado em build.signing vem do cofre (vnstudio sign-profile); VNSTUDIO_SIGN_WINDOWS_CERT/_PASSWORD/_TIMESTAMP_URL (osslsigncode) e VNSTUDIO_SIGN_MACOS_IDENTITY/_APPLE_ID/_TEAM_ID/_NOTARY_PASSWORD (codesign e notarytool, só no Mac) sobrescrevem. Sem perfil, B010.
Chave de saves: cofre do sistema ou VNSTUDIO_SAVE_KEY (base64); chave do PCK: VNSTUDIO_PCK_KEY (hex).

Códigos de saída: 0 todas as plataformas geradas (pode haver avisos); 1 erro de validação ou asset ilegível (B005); 2 pré-requisito ou dependência
ausente ou recusada (B001, B002, B003, B004, B012, B013, B014, B017) ou uso errado; 3 falha de import, verificação ou export (B006, B007); 4 erro interno.`;

export async function runBuild(args: string[]): Promise<number> {
  const flags = { platforms: undefined as Platform[] | undefined, out: undefined as string | undefined, debug: false, keepStaging: false, offline: false, trustPlugins: false, json: false, resultJson: undefined as string | undefined, newSaveKey: false, edition: undefined as Edition | undefined, godot: undefined as string | undefined, pck: undefined as string | undefined };
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--debug') flags.debug = true;
    else if (a === '--keep-staging') flags.keepStaging = true;
    else if (a === '--offline') flags.offline = true;
    else if (a === '--trust-plugins') flags.trustPlugins = true;
    else if (a === '--json') flags.json = true;
    else if (a === '--new-save-key') flags.newSaveKey = true;
    else if (a === '--result-json' && args[i + 1]) flags.resultJson = resolve(args[++i]!);
    else if (a === '--out' && args[i + 1]) flags.out = resolve(args[++i]!);
    else if (a === '--godot' && args[i + 1]) flags.godot = args[++i]!;
    else if (a === '--pck-templates' && args[i + 1]) flags.pck = resolve(args[++i]!);
    else if (a === '--edition' && (args[i + 1] === 'standard' || args[i + 1] === 'censored')) flags.edition = args[++i] as Edition;
    else if (a === '--platform' && args[i + 1]) {
      try {
        flags.platforms = normalizePlatforms(args[++i]!.split(',').map((p) => p.trim()));
      } catch (e) {
        console.error((e as Error).message);
        return 2;
      }
    } else if (a.startsWith('--')) {
      console.error(`opção desconhecida ou sem valor: ${a}`);
      return 2;
    } else rest.push(a);
  }
  if (rest.length !== 1) {
    console.error(BUILD_USAGE);
    return 2;
  }
  const r = await runBuildPipeline({
    projectDir: rest[0]!,
    debug: flags.debug,
    keepStaging: flags.keepStaging,
    offline: flags.offline,
    trustPlugins: flags.trustPlugins,
    newSaveKey: flags.newSaveKey,
    ...(flags.platforms ? { platforms: flags.platforms } : {}),
    ...(flags.out ? { outDir: flags.out } : {}),
    ...(flags.edition ? { edition: flags.edition } : {}),
    ...(flags.godot ? { godot: flags.godot } : {}),
    ...(flags.pck ? { pckTemplatesDir: flags.pck } : {}),
    log: (l) => console.error(l),
  });
  console.error(r.report.trimEnd());
  if (flags.resultJson) {
    await mkdir(dirname(flags.resultJson), { recursive: true });
    await writeFile(flags.resultJson, JSON.stringify(buildResultJson(r), null, 2) + '\n', 'utf8');
  }
  if (r.manifest) {
    console.error(`manifesto: ${r.manifestPath}`);
    if (flags.json) console.log(JSON.stringify(r.manifest, null, 2));
  }
  return r.exitCode;
}
