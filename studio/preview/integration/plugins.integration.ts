/**
 * Plugins no Preview real (PP §1.3, §3; SDK §10.6): o pescaria da demo, como plugin do catálogo, vai pelo
 * `pluginPacks` até a atividade rodando no `runtime-preview.pck`; recarregar outro plugin durante ela, ou um
 * script quebrado, não deixa a história presa. Só roda com `VNSTUDIO_GODOT` e `VNSTUDIO_PREVIEW_PCK`.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PluginManagerIo } from '../../src/plugin-manager/io';
import { cachePut } from '../../src/plugin-manager/cache';
import { sriSha256 } from '../../src/plugin-manager/package';
import { confirmTrust } from '../../src/plugin-manager/trust';
import { buildPluginPacks, collectPreviewPlugins, type PackPlugin } from '../plugin-packs';
import { readProjectInput } from '../project-input';
import { PreviewSession } from '../session';
import { COMPILE_BASE } from '../testing';
import { windowUrls } from '../urls';
import { WindowTransport } from '../window-transport';
import { runtimeArgs } from './args';
import { NodeFs } from './node-fs';

const GODOT = process.env.VNSTUDIO_GODOT;
const PCK = process.env.VNSTUDIO_PREVIEW_PCK;

const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const put = (p: string, v: unknown) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v));
};
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

describe.skipIf(!GODOT || !PCK)('plugins no Preview real', () => {
  const fs = new NodeFs();
  let dir = '';
  let root = '';
  let child: ChildProcess | null = null;
  let session: PreviewSession | null = null;
  let log = '';
  let io: PluginManagerIo;

  const pack: PackPlugin = async (r, name, ns) => {
    const base = join(r, '.vnstudio/preview/plugins');
    const copy = join(base, name);
    writeFileSync(join(copy, 'project.godot'), 'config_version=5\n');
    if (walk(copy).some((f) => /\.(png|jpe?g|webp|svg|ogg|mp3|wav)$/i.test(f))) spawnSync(GODOT!, ['--headless', '--path', copy, '--import']);
    const out = join(base, `${name}.partial.pck`);
    const res = spawnSync(GODOT!, ['--headless', '--path', copy, '--script', join(base, 'pack_plugin.gd'), '--', '--ns', ns, '--out', out], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(res.stderr);
    renameSync(out, join(base, `${name}.pck`));
    rmSync(copy, { recursive: true });
  };

  const outro = (version: string) =>
    put(join(dir, 'outro/vn_plugins/outro/runtime/main.gd'), `extends VNRuntimePlugin\nfunc _vn_ready() -> void:\n\tprint("OUTRO ${version}")\n`);

  const game = () => join(dir, 'dev/vn_plugins/fishing/runtime/scenes/fishing_game.gd');

  const state = async () => (await session!.getState(['plugins'] as never)) as unknown as { phase: string; plugins: Record<string, { activity: string | null }> };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vnstudio-plugins-'));
    root = join(dir, 'demo').replace(/\\/g, '/');
    cpSync(join(COMPILE_BASE, 'demo-project'), root, { recursive: true });
    io = {
      fs,
      bytes: {
        readBytes: async (p: string) => new Uint8Array(readFileSync(p)),
        writeBytes: async (p: string, d: Uint8Array) => {
          mkdirSync(dirname(p), { recursive: true });
          writeFileSync(p, d);
        },
      },
      cacheRoot: join(dir, 'cache'),
      githubToken: async () => undefined,
      http: {},
      catalogUrl: '',
    } as unknown as PluginManagerIo;

    // o pescaria vem do cache, como um pacote baixado do catálogo
    const fixture = join(COMPILE_BASE, 'fishing-plugin');
    const files = Object.fromEntries(walk(fixture).map((f) => [relative(fixture, f).replace(/\\/g, '/'), new Uint8Array(readFileSync(f))]));
    const bytes = zipSync(files);
    const lock = json(join(root, 'plugin-lock.json'));
    const config = json(join(root, 'plugins.json'));
    lock.plugins['vnstudio.fishing'].integrity = await sriSha256(bytes);
    await cachePut(io, 'vnstudio.fishing', lock.plugins['vnstudio.fishing'].version, bytes);

    // um segundo plugin, ligado a uma pasta
    const manifest = json(join(fixture, 'plugin.json'));
    for (const k of ['activities', 'records', 'locales', 'events', 'variables', 'config_schema']) delete manifest[k];
    put(join(dir, 'outro/vn_plugins/outro/plugin.json'), {
      ...manifest, id: 'zz.outro', namespace: 'outro', name: 'Outro', version: '1.0.0',
      capabilities: { runtime: [] }, targets: ['runtime'], entrypoints: { runtime: 'runtime/main.gd' },
    });
    put(join(dir, 'outro/vn_plugins/outro/LICENSE'), 'MIT');
    outro('v1');
    const entry = { version: '1.0.0', namespace: 'outro', resolved: 'path:../outro', enabled: true, trust: 'local', requested_by: ['project'], dependencies: {} };
    lock.plugins['zz.outro'] = entry;
    config.plugins['zz.outro'] = { version: '^1.0.0', source: 'path:../outro', enabled: true, grants: { capabilities: [], variables: { read: [], write: [] }, scenes: [] }, config: {} };
    const local = { lock_version: 1, plugins: { 'zz.outro': { ...entry, link: true } } };
    put(join(root, '.vnstudio/plugin-lock.local.json'), local);
    put(join(root, 'plugin-lock.json'), lock);
    put(join(root, 'plugins.json'), config);
    for (const [id, e] of Object.entries({ ...lock.plugins, ...local.plugins })) await confirmTrust(io, root, id, e as never);

    const collect = () => collectPreviewPlugins(io, root, json(join(root, 'plugins.json')).plugins);
    const port = await freePort();
    const token = 'c3'.repeat(32);
    child = spawn(GODOT!, ['--headless', ...runtimeArgs(PCK!, root, port, token, false)]);
    child.stdout!.on('data', (d) => (log += d));
    child.stderr!.on('data', (d) => (log += d));
    const transport = new WindowTransport({ port, alive: async () => child !== null && child.exitCode === null, connectTimeoutMs: 30_000 });
    const urls = windowUrls(root);
    session = new PreviewSession({
      fs, root, transport, urls, token,
      pluginPacks: async () =>
        Object.fromEntries(Object.entries(await buildPluginPacks(io, root, (await collect()).plugins, pack)).map(([ns, file]) => [ns, urls.pluginsBase + file])),
    });
    await session.open(async () => readProjectInput(fs, root, { manifests: (await collect()).plugins.map((p) => p.input) }));

    const scene = json(join(root, 'scenes/ch01/scene_beach.json'));
    const node = scene.nodes.find((n: { type: string }) => n.type === 'plugin');
    const chapter = json(join(root, 'chapters', readdirSync(join(root, 'chapters'))[0]!));
    await session.start({ chapter: scene.chapter_id ?? chapter.id, scene: scene.id, node: node.id } as never);
  }, 90_000);

  afterAll(() => {
    session?.dispose();
    child?.kill();
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  it('o pescaria do catálogo chega à atividade', async () => {
    const s = await state();
    expect(s.phase).toBe('ACTIVITY');
    expect(s.plugins.fishing!.activity).toBe('fishing.fishing_game');
    expect(log).toContain('OUTRO v1');
  });

  it('recarregar outro plugin durante a atividade a mantém', async () => {
    outro('v2');
    await session!.refreshPlugins();
    expect((await state()).plugins.fishing!.activity).toBe('fishing.fishing_game');
    expect(log).toContain('OUTRO v2');
  }, 60_000);

  it('script quebrado é erro no log do Studio, e consertar devolve a atividade', async () => {
    // o pescaria passa a vir de uma pasta, para dar para editar
    const lock = json(join(root, 'plugin-lock.json'));
    const config = json(join(root, 'plugins.json'));
    cpSync(join(COMPILE_BASE, 'fishing-plugin'), join(dir, 'dev/vn_plugins/fishing'), { recursive: true });
    put(join(dir, 'dev/vn_plugins/fishing/LICENSE'), 'MIT');
    const entry = { ...lock.plugins['vnstudio.fishing'], resolved: 'path:../dev', trust: 'local' };
    delete entry.integrity;
    lock.plugins['vnstudio.fishing'] = entry;
    config.plugins['vnstudio.fishing'].source = 'path:../dev';
    const local = json(join(root, '.vnstudio/plugin-lock.local.json'));
    local.plugins['vnstudio.fishing'] = { ...entry, link: true };
    put(join(root, '.vnstudio/plugin-lock.local.json'), local);
    put(join(root, 'plugin-lock.json'), lock);
    put(join(root, 'plugins.json'), config);
    await confirmTrust(io, root, 'vnstudio.fishing', local.plugins['vnstudio.fishing']);

    const original = readFileSync(game(), 'utf8');
    writeFileSync(game(), 'extends Node\nfunc (((\n');
    await expect(session!.refreshPlugins()).rejects.toThrow();
    expect(session!.getSnapshot().log.some((l) => l.level === 'error' && l.message.includes('não recarregaram'))).toBe(true);

    writeFileSync(game(), original);
    await session!.refreshPlugins();
    const s = await state();
    expect(s.phase).toBe('ACTIVITY');
    expect(s.plugins.fishing!.activity).toBe('fishing.fishing_game');
  }, 90_000);
});
