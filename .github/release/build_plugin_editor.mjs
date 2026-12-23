// Compila a parte de editor de um plugin oficial (Plugin SDK §2.1): confere os tipos e empacota editor/src/index.ts
// num único módulo ESM, editor/dist/index.js, que é o que o Studio injeta no iframe isolado. O dist não vai para o
// Git; as workflows (release, demo-e2e e plugin-fishing) o geram antes do `vnplugin package`.
// Uso: node .github/release/build_plugin_editor.mjs plugins/<ns>/vn_plugins/<ns>
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { rolldown } from 'rolldown';

const dir = resolve(process.argv[2] ?? '.');
const manifest = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'));
const out = manifest.entrypoints?.editor;
if (!out) {
  console.log(`${manifest.id}: sem parte de editor`);
} else {
  const editor = join(dir, 'editor');
  const input = join(editor, 'src', 'index.ts');
  if (!existsSync(input)) throw new Error(`${manifest.id}: falta editor/src/index.ts`);
  // tipos: @vnstudio/editor-sdk é o do workspace, então precisa do `npm run build -w @vnstudio/editor-sdk` antes
  const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin', 'tsc');
  execFileSync(
    process.execPath,
    [tsc, '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--lib', 'ES2022,DOM', '--module', 'ESNext', '--moduleResolution', 'bundler', input],
    { stdio: 'inherit' },
  );
  // cwd fixo: os comentários de região trazem o caminho relativo, e o pacote tem de ser reprodutível (SDK §2.2)
  const bundle = await rolldown({ input, cwd: editor, platform: 'browser' });
  await bundle.write({ file: join(dir, out), format: 'esm' });
  await bundle.close();
  console.log(`${manifest.id}: ${out} compilado`);
}
