// Prepara o runtime do Preview para entrar no Studio (M6-14; spec 09 §1, §1.2; PP §1.1, §1.2).
// Copia, para `src-tauri/resources/`, o que o instalador embute e o processo nativo procura:
//   runtime-preview/            export Web sem threads (index.html, .js, .wasm, .pck) para o painel
//   runtime-preview/runtime-preview.pck   pacote para a janela
//   godot/godot[.exe]           o Godot embutido que abre a janela com `--main-pack`
// As cópias ficam fora do Git (`.gitignore`) e entram no instalador pela configuração `tauri.preview.conf.json`
// (`npx tauri build --config tauri.preview.conf.json`). O caminho de cada arquivo é o que `preview_runtime_dir` e
// `preview_window::locate` (src-tauri/src/lib.rs, preview_window.rs) procuram.
//
// Uso: node scripts/stage-preview-runtime.mjs --web <pasta do export Web> --pck <runtime-preview.pck> --godot <binário> [--out <pasta>]
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OUT = resolve(HERE, '..', 'src-tauri', 'resources');

/** Arquivos que o export Web precisa ter para o painel abrir. */
export const WEB_REQUIRED = ['index.html', 'index.js', 'index.wasm'];

/** O que nunca entra num artefato (spec 09 §1.2): testes, docs, specs, spikes e `.md`. */
const FORBIDDEN = /(^|\/)(tests?|docs|spikes)(\/|$)|\.md$/i;

export function stagePreviewRuntime({ web, pck, godot, out = DEFAULT_OUT, platform = process.platform }) {
  for (const [label, path] of [['--web', web], ['--pck', pck], ['--godot', godot]]) {
    if (!path || !existsSync(path)) throw new Error(`${label}: ${path ?? '(faltando)'} não existe`);
  }
  if (!statSync(web).isDirectory()) throw new Error(`--web: ${web} não é uma pasta`);
  const files = readdirSync(web, { recursive: true, encoding: 'utf8' })
    .map((f) => f.split('\\').join('/'))
    .filter((f) => statSync(join(web, f)).isFile());
  for (const needed of WEB_REQUIRED) {
    if (!files.includes(needed)) throw new Error(`o export Web não tem ${needed}`);
  }
  const bad = files.filter((f) => FORBIDDEN.test(f));
  if (bad.length > 0) throw new Error(`o export Web tem caminhos que nunca entram num artefato: ${bad.join(', ')}`);
  if (statSync(pck).size === 0) throw new Error('runtime-preview.pck está vazio');

  const previewDir = join(out, 'runtime-preview');
  const godotDir = join(out, 'godot');
  rmSync(previewDir, { recursive: true, force: true });
  rmSync(godotDir, { recursive: true, force: true });
  mkdirSync(previewDir, { recursive: true });
  mkdirSync(godotDir, { recursive: true });

  const staged = [];
  for (const f of files) {
    const target = join(previewDir, f);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(web, f), target);
    staged.push(`runtime-preview/${f}`);
  }
  copyFileSync(pck, join(previewDir, 'runtime-preview.pck'));
  staged.push('runtime-preview/runtime-preview.pck');
  const godotName = platform === 'win32' ? 'godot.exe' : 'godot';
  copyFileSync(godot, join(godotDir, godotName));
  if (platform !== 'win32') chmodSync(join(godotDir, godotName), 0o755);
  staged.push(`godot/${godotName}`);
  return staged;
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!key || argv[i + 1] === undefined) throw new Error(`argumento inválido: ${argv[i]}`);
    opts[key] = argv[i + 1];
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parseArgs(process.argv.slice(2));
    const staged = stagePreviewRuntime({ web: o.web, pck: o.pck, godot: o.godot, out: o.out ? resolve(o.out) : DEFAULT_OUT });
    console.log(`Runtime do Preview preparado (${staged.length} arquivos):`);
    for (const f of staged) console.log(`  ${f}`);
  } catch (err) {
    console.error(`stage-preview-runtime: ${err.message}`);
    process.exit(1);
  }
}
