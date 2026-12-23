import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PluginCache } from '../plugins/cache.js';
import type { HttpGet } from '../plugins/http.js';
import { machineId } from '../plugins/machine-id.js';
import { parseTrustFile, TRUST_FILE } from '../plugins/trust.js';
import { writeZip } from '../plugins/zip.js';
import { doctor, installPlugin, linkPlugin, packagePlugin, validatePluginFolder } from './commands.js';
import { godotAsset, installGodot, PINNED_GODOT } from './godot.js';
import { findPluginProject } from './project.js';
import { runVnplugin } from './cli.js';
import { createPlugin } from './scaffold.js';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const DEMO = join(REPO, 'docs', 'specs', 'examples', 'demo-project');
const FISHING = join(REPO, 'plugins', 'fishing');

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'vnplugin-test-'));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Projeto de VN da demo sem plugins, para o install não precisar da rede. */
async function emptyGame(name: string): Promise<string> {
  const game = join(tmp, name);
  await cp(DEMO, game, { recursive: true });
  await writeFile(join(game, 'plugins.json'), '{"plugins":{}}');
  await writeFile(join(game, 'plugin-lock.json'), '{"lock_version":1,"plugins":{}}');
  return game;
}

const exists = (p: string) => stat(p).then(() => true, () => false);
const quiet = () => undefined;

describe('create', () => {
  it('gera o projeto de desenvolvimento do SDK §2.4, que passa no validate e empacota', async () => {
    const made = await createPlugin({ name: 'quiz', id: 'acme.quiz', cwd: tmp });
    expect(made.root).toBe(join(tmp, 'quiz'));
    for (const f of [
      'project.godot',
      'sandbox/sandbox.tscn',
      '.vnplugin/godot.json',
      '.gitignore',
      'vn_plugins/quiz/plugin.json',
      'vn_plugins/quiz/runtime/src/quiz_plugin.gd',
      'vn_plugins/quiz/tests/runtime/test_quiz.gd',
    ]) {
      expect(await exists(join(made.root, f)), f).toBe(true);
    }
    expect(await exists(join(made.root, 'addons', 'vn_runtime_sdk', 'vn_runtime_sdk.gd'))).toBe(true);
    expect(await readFile(join(made.root, '.gitignore'), 'utf8')).toBe(
      '.godot/\naddons/vn_runtime_sdk/\n*.vnplugin\n!.vnplugin/\n.vnplugin/local.json\nvn_plugins/*/editor/node_modules/\n',
    );
    const r = validatePluginFolder(made.pluginDir);
    expect(r.errors).toEqual([]);
    const proj = await findPluginProject(made.root);
    const pkg = await packagePlugin(proj, join(tmp, 'out'));
    expect(pkg.file.endsWith('acme.quiz-0.1.0.vnplugin')).toBe(true);
    expect(pkg.integrity).toMatch(/^sha256-/);
    // o pacote não leva o ambiente de desenvolvimento
    const names = (await import('../plugins/zip.js')).readZip(await readFile(pkg.file)).map((e) => e.path);
    expect(names).toContain('plugin.json');
    expect(names.some((n) => n.startsWith('addons/') || n === 'project.godot')).toBe(false);
  });

  it('recusa nome e id inválidos e pasta já usada', async () => {
    await expect(createPlugin({ name: 'Quiz!', cwd: tmp })).rejects.toThrow(/nome inválido/);
    await expect(createPlugin({ name: 'okay', id: 'sem-ponto', cwd: tmp })).rejects.toThrow(/id inválido/);
    await expect(createPlugin({ name: 'quiz', id: 'acme.quiz', cwd: tmp })).rejects.toThrow(/já tem um projeto Godot/);
  });

  it('com editor gera editor/src e editor/dist', async () => {
    const made = await createPlugin({ name: 'cards', id: 'acme.cards', targets: ['runtime', 'editor'], cwd: tmp });
    expect(await exists(join(made.pluginDir, 'editor', 'src', 'index.ts'))).toBe(true);
    expect(validatePluginFolder(made.pluginDir).errors).toEqual([]);
  });

  it('os comandos do guia do dev funcionam como estão escritos (validate, package, link)', async () => {
    const guide = await readFile(join(REPO, 'docs', 'guias', 'guia-do-dev-de-minijogos.md'), 'utf8');
    const command = (name: string) => guide.match(new RegExp(`^vnplugin (${name}\\b[^#\\n]*)`, 'm'))![1]!.trim().split(/\s+/);
    const dir = join(tmp, 'guia', 'meu-minijogo');
    await mkdir(dir, { recursive: true });
    const run = async (argv: string[]) => {
      const errors: string[] = [];
      const code = await runVnplugin([...argv, '--dir', dir], quiet, (s) => errors.push(s));
      expect(errors, argv.join(' ')).toEqual([]);
      expect(code, argv.join(' ')).toBe(0);
    };
    await run(command('create'));
    await run(command('validate'));
    await run(command('package'));
    // o guia liga a pasta a uma VN ao lado dela
    const game = await emptyGame(join('guia', 'minha-vn'));
    const link = command('link');
    expect(link).toEqual(['link', '../minha-vn']);
    await run(['link', game]);
  });

  it('--embedded cria em plugins/<nome>/ e registra em plugins.json; o lock acompanha', async () => {
    const game = join(tmp, 'jogo');
    await cp(DEMO, game, { recursive: true });
    const code = await runVnplugin(['create', 'mini', '--id', 'acme.mini', '--embedded', game], quiet, quiet);
    expect(code).toBe(0);
    const cfg = JSON.parse(await readFile(join(game, 'plugins.json'), 'utf8'));
    expect(cfg.plugins['acme.mini'].source).toBe('path:plugins/mini');
    const lock = JSON.parse(await readFile(join(game, 'plugin-lock.json'), 'utf8'));
    expect(lock.plugins['vnstudio.fishing']).toBeDefined();
    expect(lock.plugins['acme.mini']).toMatchObject({ version: '0.1.0', embedded: true, trust: 'local', resolved: 'path:plugins/mini' });
    expect(lock.plugins['acme.mini'].integrity).toBeUndefined();
  });
});

describe('package', () => {
  it('dá o mesmo arquivo para a mesma árvore, mesmo com datas diferentes (SDK §2.2)', async () => {
    const source = join(tmp, 'fishing-source');
    await cp(FISHING, source, { recursive: true });
    const dist = join(source, 'vn_plugins', 'fishing', 'editor', 'dist');
    await mkdir(dist, { recursive: true });
    await writeFile(join(dist, 'index.js'), 'export async function activate() {}\n');
    const a = await packagePlugin(await findPluginProject(source), join(tmp, 'a'));
    const copy = join(tmp, 'fishing-copy');
    await cp(source, copy, { recursive: true });
    const old = new Date('2001-02-03T04:05:06Z');
    await utimes(join(copy, 'vn_plugins', 'fishing', 'plugin.json'), old, old);
    const b = await packagePlugin(await findPluginProject(copy), join(tmp, 'b'));
    expect(b.integrity).toBe(a.integrity);
    expect(await readFile(b.file)).toEqual(await readFile(a.file));
  });

  it('o plugin oficial fishing não tem erros no validate', async () => {
    const proj = await findPluginProject(FISHING);
    expect(validatePluginFolder(proj.pluginDir).errors).toEqual([]);
  });

  it('package recusa o plugin sem o editor/dist/ declarado no manifesto; validate só avisa (#389)', async () => {
    const made = await createPlugin({ name: 'semdist', id: 'acme.semdist', targets: ['runtime', 'editor'], cwd: tmp });
    await rm(join(made.pluginDir, 'editor', 'dist'), { recursive: true });
    const v = validatePluginFolder(made.pluginDir);
    expect(v.errors).toEqual([]);
    expect(v.warnings.map((w) => w.code)).toContain('W027');
    await expect(packagePlugin(await findPluginProject(made.root), join(tmp, 'semdist-out'))).rejects.toThrow(/editor\/dist\/index\.js.*compile/);
  });

  it('package recusa plugin com erro de validação', async () => {
    const made = await createPlugin({ name: 'ruim', id: 'acme.ruim', cwd: tmp });
    await writeFile(join(made.pluginDir, 'runtime', 'src', 'ruim_plugin.gd'), 'class_name Outra\nextends VNRuntimePlugin\n');
    const msgs: string[] = [];
    const code = await runVnplugin(['package', '--dir', made.root], quiet, (s) => msgs.push(s));
    expect(code).toBe(1);
    expect(msgs.join('\n')).toMatch(/erros/);
    expect(validatePluginFolder(made.pluginDir).errors.map((e) => e.code)).toContain('P011');
  });
});

describe('validate', () => {
  it('avisa quando compatibility.godot não inclui o Godot fixado e erra entrypoint ausente', async () => {
    const made = await createPlugin({ name: 'velho', id: 'acme.velho', cwd: tmp });
    const file = join(made.pluginDir, 'plugin.json');
    const m = JSON.parse(await readFile(file, 'utf8'));
    m.compatibility.godot = '>=3.0.0 <4.0.0';
    m.entrypoints.runtime = 'runtime/src/nao_existe.gd';
    await writeFile(file, JSON.stringify(m));
    const r = validatePluginFolder(made.pluginDir);
    expect(r.warnings.map((w) => w.code)).toContain('W026');
    expect(r.errors.some((e) => e.detail.includes('nao_existe.gd'))).toBe(true);
  });
});

describe('link', () => {
  it('grava o vínculo só em .vnstudio/plugin-lock.local.json', async () => {
    const game = join(tmp, 'jogo-link');
    await cp(DEMO, game, { recursive: true });
    const proj = await findPluginProject(FISHING);
    const plugins = await readFile(join(game, 'plugins.json'), 'utf8');
    const lockBefore = await readFile(join(game, 'plugin-lock.json'), 'utf8');
    const home = await mkdtemp(join(tmpdir(), 'vn-home-'));
    const file = await linkPlugin(proj, game, home);
    const confirmed = parseTrustFile(await readFile(join(game, TRUST_FILE), 'utf8')).confirmed;
    expect(Object.values(confirmed)).toMatchObject([{ machine: await machineId(home), linked: expect.stringContaining('path:') }]);
    const local = JSON.parse(await readFile(file, 'utf8'));
    expect(local.plugins['vnstudio.fishing']).toMatchObject({ link: true, trust: 'local', enabled: true });
    expect(local.plugins['vnstudio.fishing'].integrity).toBeUndefined();
    expect(local.plugins['vnstudio.fishing'].resolved).toMatch(/^path:.*vn_plugins\/fishing$/);
    expect(await readFile(join(game, 'plugins.json'), 'utf8')).toBe(plugins);
    expect(await readFile(join(game, 'plugin-lock.json'), 'utf8')).toBe(lockBefore);
  });
});

describe('install', () => {
  it('instala um .vnplugin: copia para vendor/plugins, atualiza plugins.json e o lock com integrity', async () => {
    const made = await createPlugin({ name: 'cartas', id: 'acme.cartas', cwd: tmp });
    const pkg = await packagePlugin(await findPluginProject(made.root), join(tmp, 'pkgs'));
    const game = await emptyGame('jogo-install');
    const cache = new PluginCache(join(tmp, 'cache'));
    const r = await installPlugin({ projectDir: game, source: pkg.file, cache, http: (async () => ({ status: 404, body: new Uint8Array() })) as HttpGet });
    expect(r).toMatchObject({ id: 'acme.cartas', version: '0.1.0', source: 'path:vendor/plugins/acme.cartas-0.1.0.vnplugin' });
    expect(await exists(join(game, 'vendor', 'plugins', 'acme.cartas-0.1.0.vnplugin'))).toBe(true);
    const cfg = JSON.parse(await readFile(join(game, 'plugins.json'), 'utf8'));
    expect(cfg.plugins['acme.cartas']).toMatchObject({ version: '^0.1.0', enabled: true });
    const lock = JSON.parse(await readFile(join(game, 'plugin-lock.json'), 'utf8'));
    expect(lock.plugins['acme.cartas'].integrity).toBe(pkg.integrity);
  });

  it('volta plugins.json se o lock não fecha', async () => {
    const game = await emptyGame('jogo-install-falha');
    const before = await readFile(join(game, 'plugins.json'), 'utf8');
    const http: HttpGet = async () => ({ status: 404, body: new Uint8Array() });
    await expect(
      installPlugin({ projectDir: game, source: 'acme.inexistente', cache: new PluginCache(join(tmp, 'cache2')), http }),
    ).rejects.toThrow();
    expect(await readFile(join(game, 'plugins.json'), 'utf8')).toBe(before);
  });
});

describe('godot', () => {
  it('nomes dos arquivos oficiais por plataforma', () => {
    expect(godotAsset('4.7.2', { platform: 'linux', arch: 'x64' })).toEqual({ zip: 'Godot_v4.7.2-stable_linux.x86_64.zip', exe: 'Godot_v4.7.2-stable_linux.x86_64' });
    expect(godotAsset('4.7.2', { platform: 'win32', arch: 'x64' }).zip).toBe('Godot_v4.7.2-stable_win64.exe.zip');
    expect(godotAsset('4.7.2', { platform: 'darwin', arch: 'arm64' }).zip).toBe('Godot_v4.7.2-stable_macos.universal.zip');
  });

  it('install confere o SHA-512 e descompacta em ~/.vnstudio/godot/<versão>/', async () => {
    const host = { platform: 'linux' as const, arch: 'x64' };
    const { zip, exe } = godotAsset(PINNED_GODOT, host);
    const body = writeZip([{ path: exe, data: Buffer.from('#!/bin/sh\necho fake\n') }]);
    const sha = createHash('sha512').update(body).digest('hex');
    const mk = (hash: string): HttpGet => async (url) =>
      url.endsWith('SHA512-SUMS.txt')
        ? { status: 200, body: Buffer.from(`${hash}  ${zip}\n`) }
        : { status: 200, body };
    const home = join(tmp, 'home');
    const exePath = await installGodot(mk(sha), { home, host });
    expect(exePath).toBe(join(home, '.vnstudio', 'godot', PINNED_GODOT, exe));
    if (process.platform !== 'win32') expect((await stat(exePath)).mode & 0o111).not.toBe(0);
    await expect(installGodot(mk('0'.repeat(128)), { home: join(tmp, 'home2'), host })).rejects.toThrow(/não confere/);
    expect(await exists(join(tmp, 'home2', '.vnstudio', 'godot'))).toBe(false);
  });
});

describe('doctor', () => {
  it('--fix restaura o addon e o pino do Godot', async () => {
    const made = await createPlugin({ name: 'doente', id: 'acme.doente', cwd: tmp });
    await rm(join(made.root, 'addons'), { recursive: true });
    await writeFile(join(made.root, '.vnplugin', 'godot.json'), '{"godot":"4.0.0"}');
    const bad = await doctor(made.root, false, undefined, 'godot-que-nao-existe');
    expect(bad.find((l) => l.label === 'Runtime SDK (projeto)')!.ok).toBe(false);
    expect(bad.find((l) => l.label.startsWith('Godot do projeto'))!.ok).toBe(false);
    const fixed = await doctor(made.root, true, undefined, 'godot-que-nao-existe');
    expect(fixed.find((l) => l.label === 'Runtime SDK (projeto)')!.ok).toBe(true);
    expect(fixed.find((l) => l.label.startsWith('Godot do projeto'))!.ok).toBe(true);
    expect(JSON.parse(await readFile(join(made.root, '.vnplugin', 'godot.json'), 'utf8'))).toEqual({ godot: PINNED_GODOT });
    expect(await exists(join(made.root, 'addons', 'vn_runtime_sdk', 'vn_runtime_sdk.gd'))).toBe(true);
  });
});
