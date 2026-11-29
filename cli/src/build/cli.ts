/** `vnstudio stage <projeto> --out <pasta> [--plugin <pasta>...]`: monta o Build Staging (BS §4) e para aí. */
import { existsSync, readFileSync } from 'node:fs';
import type { PluginLock } from '@vnstudio/plugin-schema';
import { join, resolve } from 'node:path';
import { compileProject, loadProject } from '../bundle/index.js';
import { PluginCache } from '../plugins/cache.js';
import { githubTokenProvider } from '../plugins/credentials.js';
import { LOCK_FILE, prepareDependencies, readLocks, type PreparedPlugin } from '../plugins/dependencies.js';
import { fetchGet } from '../plugins/http.js';
import { packPluginFolder } from '../plugins/pack.js';
import { validateProject } from '../validate/index.js';
import { PINNED_GODOT } from './godot-project.js';
import { AssetCache } from './assets.js';
import { ProtectionError } from './protection.js';
import { defaultTemplateDirs, stageBuild, StagingError } from './staging.js';
import { ExportError, exportPlatforms } from './export.js';
import { normalizePlatforms, type Platform } from './export-presets.js';
import type { Edition } from '../bundle/input.js';

export const STAGE_USAGE = `uso: vnstudio stage <pasta-do-projeto> --out <pasta-de-staging> [--offline] [--edition standard|censored] [--platform windows,linux,macos,web] [--plugin <pasta>...]

  --plugin <pasta>   usa a pasta vn_plugins/<namespace>/ do plugin no lugar do lock (desenvolvimento e testes)
  --platform <lista> plataformas do export_presets.cfg (BS §7); o padrão é build.platforms
  --offline          não consulta o catálogo nem baixa nada; falta no cache é erro
  --release          build de release: .vnb cifrado e chave de saves do projeto (BS §8); o padrão é debug
  --new-save-key     gera chave de saves nova mesmo com save_key_id (todos os saves dos jogadores aparecerão como modificados)
  --pck-templates <pasta>
                     templates compilados com a chave, para build.protection.encrypt_pck (BS §8.4)

A chave de saves vem do cofre do sistema (vnstudio/<project_id>/save-key) ou de VNSTUDIO_SAVE_KEY (base64); a do PCK, de VNSTUDIO_PCK_KEY (hex).
Sai com 0 ao montar o staging, 1 com erro de validação, 2 com dependência ausente, template incompleto ou chave ausente (B012, B017).`;

export async function runStage(args: string[]): Promise<number> {
  const flags = { out: undefined as string | undefined, offline: false, edition: undefined as Edition | undefined, plugins: [] as string[], platforms: undefined as Platform[] | undefined, release: false, newSaveKey: false, pckTemplates: undefined as string | undefined };
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--offline') flags.offline = true;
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

    let prepared: PreparedPlugin[] = [];
    if (flags.plugins.length) {
      for (const dir of flags.plugins) {
        const manifest = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as { id: string; version: string; namespace: string };
        prepared.push({ id: manifest.id, version: manifest.version, namespace: manifest.namespace, trust: 'local', from: 'embedded', folder: dir, package: await packPluginFolder(dir) });
      }
    } else {
      // Projeto sem plugins pode não ter plugin-lock.json: lock vazio.
      const { lock, localLock } = existsSync(join(projectDir, LOCK_FILE))
        ? await readLocks(projectDir)
        : { lock: { lock_version: 1, plugins: {} } as PluginLock, localLock: undefined };
      const report = await prepareDependencies({
        projectDir,
        lock,
        ...(localLock ? { localLock } : {}),
        export: true,
        offline: flags.offline,
        cache: new PluginCache(),
        http: fetchGet,
        githubToken: githubTokenProvider(),
      });
      for (const i of report.issues) console.error(`${i.code ?? ''} ${i.message}`.trim());
      if (report.issues.some((i) => i.code !== 'B015')) return 2;
      prepared = report.plugins;
    }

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
