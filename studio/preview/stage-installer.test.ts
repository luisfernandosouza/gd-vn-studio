import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sem tipos
import { checkStaged, isReleaseTemplate, productionClosure, stageInstaller } from '../scripts/stage-installer.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function put(path: string, content = 'x') {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

const TEMPLATES = ['version.txt', 'windows_release_x86_64.exe', 'windows_debug_x86_64.exe', 'linux_release.x86_64', 'linux_debug.x86_64', 'macos.zip', 'web_nothreads_release.zip', 'web_nothreads_debug.zip', 'android_release.apk'];

function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'installer-'));
  dirs.push(dir);
  const cli = join(dir, 'repo', 'cli');
  put(join(cli, 'package.json'), JSON.stringify({ name: '@vnstudio/cli', version: '1.2.3', bin: { vnstudio: './dist/bin/vnstudio.js' }, dependencies: { ajv: '^8' }, devDependencies: { vitest: '1' } }));
  put(join(cli, 'dist/bin/vnstudio.js'));
  put(join(cli, 'dist/build/export.js.map'));
  const mods = join(dir, 'repo', 'node_modules');
  put(join(mods, 'ajv/package.json'), JSON.stringify({ name: 'ajv', dependencies: { 'fast-deep-equal': '^3' } }));
  put(join(mods, 'ajv/lib/ajv.js'));
  put(join(mods, 'ajv/README.md'));
  put(join(mods, 'ajv/docs/x.js'));
  put(join(mods, 'fast-deep-equal/package.json'), JSON.stringify({ name: 'fast-deep-equal' }));
  put(join(mods, 'fast-deep-equal/index.js'));
  put(join(mods, 'vitest/package.json'), '{}');
  const runtime = join(dir, 'repo', 'runtime');
  put(join(runtime, 'project.godot'));
  put(join(runtime, 'vn_runtime/main.gd'));
  put(join(runtime, 'vn_runtime/presets/classic/font.ttf'));
  put(join(runtime, 'tests/t.gd'));
  put(join(runtime, '.godot/cache'));
  put(join(runtime, 'README.md'));
  const sdk = join(dir, 'repo', 'sdk', 'runtime');
  put(join(sdk, 'addons/vn_runtime_sdk/plugin.cfg'));
  put(join(sdk, 'tests/t.gd'));
  const specs = join(dir, 'repo', 'docs', 'specs');
  put(join(specs, 'schemas/common.schema.json'), '{}');
  put(join(specs, 'presets/classic/theme.json'), '{}');
  put(join(specs, 'README.md'));
  const templates = join(dir, 'templates');
  for (const f of TEMPLATES) put(join(templates, f));
  put(join(dir, 'node-bin'), 'node');
  return { dir, cli, runtime, sdk, specs, templates, node: join(dir, 'node-bin'), out: join(dir, 'res') };
}

describe('stage-installer (M8-03)', () => {
  it('monta a CLI com só as dependências de produção, o runtime, as specs, o Node e os templates', () => {
    const r = rig();
    const res = stageInstaller({ ...r, platform: 'linux' });
    const o = r.out;
    expect(res.dependencies).toEqual(['ajv', 'fast-deep-equal']);
    expect(existsSync(join(o, 'engine/cli/dist/bin/vnstudio.js'))).toBe(true);
    expect(existsSync(join(o, 'engine/cli/dist/build/export.js.map'))).toBe(false);
    expect(existsSync(join(o, 'engine/node_modules/ajv/lib/ajv.js'))).toBe(true);
    expect(existsSync(join(o, 'engine/node_modules/fast-deep-equal/index.js'))).toBe(true);
    expect(existsSync(join(o, 'engine/node_modules/vitest'))).toBe(false);
    expect(existsSync(join(o, 'engine/node_modules/ajv/README.md'))).toBe(false);
    expect(existsSync(join(o, 'engine/node_modules/ajv/docs'))).toBe(false);
    const pkg = JSON.parse(readFileSync(join(o, 'engine/cli/package.json'), 'utf8'));
    expect(pkg).toMatchObject({ type: 'module', version: '1.2.3', dependencies: { ajv: '^8' } });
    expect(pkg.devDependencies).toBeUndefined();
    // A CLI acha o template subindo a partir do módulo: runtime/ e sdk/runtime/ ficam ao lado de cli/.
    expect(existsSync(join(o, 'engine/runtime/project.godot'))).toBe(true);
    expect(existsSync(join(o, 'engine/runtime/vn_runtime/presets/classic/font.ttf'))).toBe(true);
    expect(existsSync(join(o, 'engine/runtime/tests'))).toBe(false);
    expect(existsSync(join(o, 'engine/runtime/.godot'))).toBe(false);
    expect(existsSync(join(o, 'engine/runtime/README.md'))).toBe(false);
    expect(existsSync(join(o, 'engine/sdk/runtime/addons/vn_runtime_sdk/plugin.cfg'))).toBe(true);
    expect(existsSync(join(o, 'engine/sdk/runtime/tests'))).toBe(false);
    expect(existsSync(join(o, 'specs/schemas/common.schema.json'))).toBe(true);
    expect(existsSync(join(o, 'specs/presets/classic/theme.json'))).toBe(true);
    expect(existsSync(join(o, 'engine/presets/classic/theme.json'))).toBe(true);
    expect(existsSync(join(o, 'specs/README.md'))).toBe(false);
    expect(statSync(join(o, 'node/node')).mode & 0o111).not.toBe(0);
  });

  it('leva só os templates de release de Windows, Linux, macOS e Web', () => {
    const r = rig();
    const res = stageInstaller({ ...r, platform: 'linux' });
    expect(res.templates).toEqual(['linux_release.x86_64', 'macos.zip', 'version.txt', 'web_nothreads_release.zip', 'windows_release_x86_64.exe']);
    expect(existsSync(join(r.out, 'export-templates/4.7.2.stable/version.txt'))).toBe(true);
    expect(existsSync(join(r.out, 'export-templates/4.7.2.stable/linux_debug.x86_64'))).toBe(false);
  });

  it('o Node do Windows se chama node.exe e o Godot de console vai para godot/', () => {
    const r = rig();
    put(join(r.dir, 'gc.exe'), 'c');
    stageInstaller({ ...r, godotConsole: join(r.dir, 'gc.exe'), platform: 'win32' });
    expect(existsSync(join(r.out, 'node/node.exe'))).toBe(true);
    expect(existsSync(join(r.out, 'godot/godot_console.exe'))).toBe(true);
  });

  it('não apaga o runtime do Preview já preparado', () => {
    const r = rig();
    put(join(r.out, 'runtime-preview/index.html'));
    put(join(r.out, 'godot/godot'));
    stageInstaller({ ...r, platform: 'linux' });
    expect(existsSync(join(r.out, 'runtime-preview/index.html'))).toBe(true);
    expect(existsSync(join(r.out, 'godot/godot'))).toBe(true);
  });

  it('recusa a falta da CLI compilada, de um template ou de uma dependência', () => {
    const r = rig();
    rmSync(join(r.cli, 'dist'), { recursive: true });
    expect(() => stageInstaller(r)).toThrow(/vnstudio\.js.*npm run build/);
    const t = rig();
    rmSync(join(t.templates, 'macos.zip'));
    expect(() => stageInstaller(t)).toThrow(/macos\.zip/);
    const d = rig();
    rmSync(join(d.dir, 'repo/node_modules/fast-deep-equal'), { recursive: true });
    expect(() => stageInstaller(d)).toThrow(/fast-deep-equal/);
  });

  it('productionClosure segue as dependências em cadeia', () => {
    const r = rig();
    expect(productionClosure(r.cli, ['ajv']).map((d: string) => d.replace(`${r.dir}/repo/`, ''))).toEqual(['node_modules/ajv', 'node_modules/fast-deep-equal']);
  });

  it('usa a versão aninhada em cli/node_modules, como o Node (o ajv 8 da CLI)', () => {
    const r = rig();
    put(join(r.cli, 'node_modules/ajv/package.json'), JSON.stringify({ name: 'ajv', version: '8.0.0' }));
    put(join(r.cli, 'node_modules/ajv/dist/2020.js'));
    const res = stageInstaller({ ...r, platform: 'linux' });
    expect(res.dependencies).toEqual(['ajv']);
    expect(existsSync(join(r.out, 'engine/cli/node_modules/ajv/dist/2020.js'))).toBe(true);
    expect(existsSync(join(r.out, 'engine/node_modules/ajv'))).toBe(false);
  });

  it('checkStaged acha caminho proibido e mídia fora dos presets', () => {
    const r = rig();
    stageInstaller({ ...r, platform: 'linux' });
    expect(checkStaged(r.out)).toEqual([]);
    put(join(r.out, 'engine/runtime/tests/x.gd'));
    put(join(r.out, 'engine/runtime/vn_runtime/logo.png'));
    put(join(r.out, 'specs/docs/leia.md'));
    const errors: string[] = checkStaged(r.out);
    expect(errors.some((e) => e.includes('engine/runtime/tests/x.gd'))).toBe(true);
    expect(errors.some((e) => e.includes('mídia fora dos presets: engine/runtime/vn_runtime/logo.png'))).toBe(true);
    expect(errors.some((e) => e.includes('specs/docs/leia.md'))).toBe(true);
  });

  it('isReleaseTemplate', () => {
    expect(TEMPLATES.filter(isReleaseTemplate)).toEqual(['version.txt', 'windows_release_x86_64.exe', 'linux_release.x86_64', 'macos.zip', 'web_nothreads_release.zip']);
  });
});
