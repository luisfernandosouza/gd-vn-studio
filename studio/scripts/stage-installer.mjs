// Prepara o que o instalador do Studio embute além do runtime do Preview (M8-03; spec 09 §1, §1.2; README das specs,
// "Godot embutido no Studio"). Junto de `stage-preview-runtime.mjs` (export Web, `.pck` e Godot), põe em
// `src-tauri/resources/` o necessário para o assistente de exportação rodar `vnstudio build` sem internet:
//   engine/cli/                  a CLI compilada (`dist/`) e, em `engine/cli/node_modules` e `engine/node_modules`, só as
//                                dependências de produção dela (resolvidas como o Node resolve)
//   engine/runtime/              o template do runtime (sem tests/, .godot/ e .md)
//   engine/sdk/runtime/          o addon do Runtime SDK que o staging copia para o jogo
//   engine/presets/              os presets que a CLI acha subindo a partir do módulo (cópia dos de specs/presets)
//   specs/schemas, specs/presets os schemas e os presets que o build COPIA de docs/specs/ (spec 09 §1.2)
//   node/node[.exe]              o Node que roda a CLI
//   export-templates/<versão>/   os templates de exportação do Godot (só release), instalados na pasta de dados do
//                                Godot na primeira exportação (src-tauri/src/embedded.rs)
//   godot/godot_console.exe      no Windows, o Godot com console, para a CLI capturar o log (opcional)
// A CLI acha o template subindo a partir do próprio módulo (`defaultTemplateDirs`), por isso `engine/` repete o
// desenho do monorepo (`runtime/` e `sdk/runtime/` ao lado de `cli/`).
// Tudo fica fora do Git (`.gitignore`) e entra no instalador pela `tauri.installer.conf.json`.
//
// Uso: node scripts/stage-installer.mjs --cli <cli/> --runtime <runtime/> --sdk <sdk/runtime/> --specs <docs/specs/>
//        --node <binário do node> --templates <pasta dos templates> [--godot-console <exe>] [--root <raiz do repositório>]
//        [--out <pasta>]
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OUT = resolve(HERE, '..', 'src-tauri', 'resources');

/** Versão do Godot que o runtime exige (`PINNED_GODOT` da CLI). O nome da pasta dos templates segue o do Godot. */
export const TEMPLATES_VERSION_DIR = '4.7.2.stable';

/** O que nunca entra num artefato (spec 09 §1.2): testes, docs, specs, spikes e `.md`. */
const FORBIDDEN = /(^|\/)(tests?|docs|spikes)(\/|$)|\.md$/i;
const MEDIA = /\.(png|jpe?g|webp|gif|svg|bmp|tga|ogg|oga|wav|mp3|flac|mp4|webm|ogv|ttf|otf|woff2?)$/i;
/** Mídia só nos presets do runtime (spec 09 §1.2). */
const MEDIA_ALLOWED = ['engine/runtime/vn_runtime/presets/', 'engine/presets/', 'specs/presets/'];

/** Do template do runtime não vai: testes, caches do Godot, pastas geradas e `.md`. */
function runtimeExcluded(rel) {
  const parts = rel.split('/');
  return parts.includes('tests') || parts.includes('.godot') || parts[0] === 'vn_content' || parts[0] === 'vn_plugins' || /\.md$/i.test(rel);
}

/** Das dependências da CLI não vai o que a spec 09 §1.2 proíbe (leia-me, testes, docs). */
function dependencyExcluded(rel) {
  return FORBIDDEN.test(rel);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const rel = name.split(sep).join('/');
    if (statSync(join(dir, name)).isFile()) out.push(rel);
  }
  return out;
}

function copyTree(src, dst, excluded) {
  cpSync(src, dst, {
    recursive: true,
    filter: (s) => {
      const rel = relative(src, s).split(sep).join('/');
      return rel === '' || !excluded(rel);
    },
  });
}

/** Acha `name` como o Node acha: em `<pasta>/node_modules/` subindo a partir de `from`. */
function findPackage(from, name) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}

/**
 * As pastas dos pacotes de `names` e, em cadeia, das `dependencies` deles, resolvidas como o Node resolve a partir
 * de `from` (a pasta da CLI: o `ajv` 8 dela fica em `cli/node_modules`, o resto em `node_modules` da raiz).
 */
export function productionClosure(from, names) {
  const found = new Map();
  const queue = names.map((name) => ({ name, from }));
  while (queue.length > 0) {
    const { name, from: origin } = queue.shift();
    const dir = findPackage(origin, name);
    if (!dir) throw new Error(`dependência ${name} não está em node_modules a partir de ${origin} (rode npm ci)`);
    if (found.has(dir)) continue;
    found.set(dir, name);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    for (const dep of Object.keys(pkg.dependencies ?? {})) queue.push({ name: dep, from: dir });
  }
  return [...found.keys()].sort();
}

/** Templates de exportação que o instalador leva: só release (nada de debug), para Windows, Linux, macOS e Web. */
export function isReleaseTemplate(file) {
  if (file === 'version.txt') return true;
  if (/debug/i.test(file) || /(^|\/)(android|ios)/i.test(file)) return false;
  return /^(windows|linux)_release/.test(file) || file === 'macos.zip' || /^web_(nothreads_)?release\.zip$/.test(file);
}

/** O que o instalador não pode ter, em qualquer pasta preparada (spec 09 §1.2). Devolve as mensagens de erro. */
export function checkStaged(out, { engine = true } = {}) {
  const errors = [];
  const roots = ['engine', 'specs'].filter((r) => existsSync(join(out, r)));
  for (const root of roots) {
    for (const f of walk(join(out, root))) {
      const path = `${root}/${f}`;
      if (FORBIDDEN.test(path.replace(/^engine\/(cli\/)?node_modules\//, ''))) errors.push(`caminho que nunca entra num artefato: ${path}`);
      else if (MEDIA.test(path) && !MEDIA_ALLOWED.some((p) => path.startsWith(p))) {
        errors.push(`mídia fora dos presets: ${path}`);
      }
    }
  }
  if (engine) {
    for (const need of ['engine/cli/dist/bin/vnstudio.js', 'engine/runtime/project.godot', 'engine/sdk/runtime/addons', 'engine/presets/classic', 'specs/schemas/common.schema.json']) {
      if (!existsSync(join(out, need))) errors.push(`falta ${need}`);
    }
  }
  return errors;
}

export function stageInstaller({ cli, runtime, sdk, specs, node, templates, godotConsole, repoRoot, out = DEFAULT_OUT, platform = process.platform }) {
  for (const [label, path] of [['--cli', join(cli ?? '', 'dist', 'bin', 'vnstudio.js')], ['--runtime', join(runtime ?? '', 'project.godot')], ['--sdk', join(sdk ?? '', 'addons')], ['--specs', join(specs ?? '', 'schemas')], ['--node', node], ['--templates', join(templates ?? '', 'version.txt')]]) {
    if (!path || !existsSync(path)) throw new Error(`${label}: ${path ?? '(faltando)'} não existe${label === '--cli' ? ' (rode npm run build -w @vnstudio/cli)' : ''}`);
  }
  if (!statSync(node).isFile() || statSync(node).size === 0) throw new Error('--node: o binário do Node está vazio');
  const root = repoRoot ?? join(cli, '..');
  const cliPkg = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
  const depDirs = productionClosure(cli, Object.keys(cliPkg.dependencies ?? {}));
  if (!existsSync(join(specs, 'presets'))) throw new Error(`--specs: ${join(specs, 'presets')} não existe`);

  const engineDir = join(out, 'engine');
  for (const sub of ['engine', 'specs', 'node', 'export-templates']) rmSync(join(out, sub), { recursive: true, force: true });
  mkdirSync(join(engineDir, 'cli'), { recursive: true });

  // CLI: dist/ e só as dependências de produção (o package.json fica sem devDependencies, só `type: module` importa).
  copyTree(join(cli, 'dist'), join(engineDir, 'cli', 'dist'), (rel) => /\.map$/.test(rel));
  writeFileSync(
    join(engineDir, 'cli', 'package.json'),
    `${JSON.stringify({ name: cliPkg.name, version: cliPkg.version, type: 'module', bin: cliPkg.bin, dependencies: cliPkg.dependencies }, null, 2)}\n`,
  );
  // Cada pacote vai para o mesmo lugar relativo à raiz do repositório, sob `engine/`: a resolução do Node
  // (`engine/cli/node_modules/ajv`, `engine/node_modules/semver`...) continua a mesma de dentro do monorepo.
  const copied = [];
  for (const d of depDirs) {
    const rel = relative(root, d).split(sep).join('/');
    if (copied.some((c) => rel.startsWith(`${c}/`))) continue;
    copied.push(rel);
    copyTree(d, join(engineDir, rel), dependencyExcluded);
  }
  const deps = depDirs.map((d) => relative(root, d).split(sep).join('/').replace(/^(cli\/)?node_modules\//, ''));

  copyTree(runtime, join(engineDir, 'runtime'), runtimeExcluded);
  copyTree(sdk, join(engineDir, 'sdk', 'runtime'), (rel) => runtimeExcluded(rel));
  copyTree(join(specs, 'schemas'), join(out, 'specs', 'schemas'), () => false);
  copyTree(join(specs, 'presets'), join(out, 'specs', 'presets'), () => false);
  // A CLI procura `presets/` subindo a partir do módulo (`defaultPresetsDir`): `engine/presets/` é essa cópia.
  copyTree(join(specs, 'presets'), join(engineDir, 'presets'), () => false);

  const nodeName = platform === 'win32' ? 'node.exe' : 'node';
  mkdirSync(join(out, 'node'), { recursive: true });
  copyFileSync(node, join(out, 'node', nodeName));
  if (platform !== 'win32') chmodSync(join(out, 'node', nodeName), 0o755);

  const tplOut = join(out, 'export-templates', TEMPLATES_VERSION_DIR);
  mkdirSync(tplOut, { recursive: true });
  const tplFiles = walk(templates).filter(isReleaseTemplate);
  for (const need of ['windows_release_x86_64.exe', 'linux_release.x86_64', 'macos.zip']) {
    if (!tplFiles.includes(need)) throw new Error(`--templates: falta ${need} (templates de release)`);
  }
  if (!tplFiles.some((f) => /^web_(nothreads_)?release\.zip$/.test(f))) throw new Error('--templates: falta o template Web de release');
  for (const f of tplFiles) {
    mkdirSync(dirname(join(tplOut, f)), { recursive: true });
    copyFileSync(join(templates, f), join(tplOut, f));
  }

  if (godotConsole) {
    if (!existsSync(godotConsole)) throw new Error(`--godot-console: ${godotConsole} não existe`);
    mkdirSync(join(out, 'godot'), { recursive: true });
    copyFileSync(godotConsole, join(out, 'godot', 'godot_console.exe'));
  }

  const errors = checkStaged(out);
  if (errors.length > 0) throw new Error(`o que o instalador embute não confere:\n  ${errors.join('\n  ')}`);

  return {
    dependencies: deps,
    templates: tplFiles.sort(),
    files: walk(out).filter((f) => !f.startsWith('runtime-preview/') && !f.startsWith('godot/')).length,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!key || argv[i + 1] === undefined) throw new Error(`argumento inválido: ${argv[i]}`);
    opts[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[i + 1];
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parseArgs(process.argv.slice(2));
    const abs = (p) => (p ? resolve(p) : p);
    const r = stageInstaller({
      cli: abs(o.cli),
      runtime: abs(o.runtime),
      sdk: abs(o.sdk),
      specs: abs(o.specs),
      node: abs(o.node),
      templates: abs(o.templates),
      godotConsole: abs(o.godotConsole),
      repoRoot: abs(o.root),
      out: o.out ? resolve(o.out) : DEFAULT_OUT,
    });
    console.log(`Instalador preparado: ${r.files} arquivos, dependências da CLI: ${r.dependencies.join(', ')}`);
    console.log(`Templates de exportação (${r.templates.length}): ${r.templates.join(', ')}`);
  } catch (err) {
    console.error(`stage-installer: ${err.message}`);
    process.exit(1);
  }
}
