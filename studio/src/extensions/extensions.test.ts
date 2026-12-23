/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLoopback } from '../../../sdk/editor/src/bridge';
import { connectExtension } from '../../../sdk/editor/src/client';
import type { EditorExtensionModule, PluginContext } from '../../../sdk/editor/src/types';
import { createTestHost } from '../../../sdk/editor/src/testing';
import * as fishing from '../../../plugins/fishing/vn_plugins/fishing/editor/src/index';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { BOOT_HASH, buildSrcdoc, createExtensionHost, EXTENSION_CSP, EXTENSION_SANDBOX, type ExtensionHostDeps, type PluginIdentity } from '.';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const SCENE = '019a7a00-1388-7f6b-b667-94bbd1305982';

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function demoStore(): Promise<DocumentStore> {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, '/demo');
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const result = await openProject(fs, '/demo');
  if (result.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, result.project);
  return createDocumentStore({ fs, root: '/demo', doc, disk, saveDelayMs: 60_000 });
}

const FISHING: PluginIdentity = {
  id: 'vnstudio.fishing',
  namespace: 'fishing',
  declared: ['commands', 'notifications', 'preview'],
  granted: ['editor:preview', 'editor:commands', 'editor:notifications'],
};

async function setup(module: EditorExtensionModule, plugin: PluginIdentity = FISHING, deps: Partial<ExtensionHostDeps> = {}) {
  const store = await demoStore();
  const notify = vi.fn();
  const startPreview = vi.fn(async () => {});
  const host = createExtensionHost({ store, notify, startPreview, ...deps });
  const [pluginSide, hostSide] = createLoopback();
  host.connect(plugin, hostSide);
  let ctx!: PluginContext;
  const { peer: pluginPeer } = await connectExtension(pluginSide, { ...module, activate: async (c) => { ctx = c; await module.activate(c); } }, { pluginId: plugin.id, namespace: plugin.namespace, createElement: () => ({}) as HTMLElement });
  return { store, host, ctx, notify, startPreview, pluginPeer };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 5));
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e: { code: string }) => e.code);

describe('aceite M7-04: comando de editor do fishing', () => {
  it('abre o Preview no nó de pescaria selecionado', async () => {
    const { host, startPreview } = await setup(fishing);
    await tick();
    expect(host.commands()).toEqual(['vnstudio.fishing:play_fishing_here']);
    host.emit('node.selected', { scene: SCENE, node: 'n1', type: 'plugin' });
    await tick();
    await host.executeCommand('play_fishing_here');
    expect(startPreview).toHaveBeenCalledWith({ scene: SCENE, node: 'n1', variables: undefined });
  });

  it('sem um passo de atividade selecionado, avisa em vez de abrir o Preview', async () => {
    const { host, startPreview, notify } = await setup(fishing);
    await tick();
    host.emit('node.selected', { scene: SCENE, node: 'n2', type: 'dialogue' });
    await tick();
    await host.executeCommand('vnstudio.fishing:play_fishing_here');
    expect(startPreview).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('vnstudio.fishing', 'Select a fishing activity step first.', 'info');
  });
});

describe('permissões da bridge', () => {
  const noop: EditorExtensionModule = { activate() {} };

  it('recusa método sem a capacidade, mesmo declarada mas não concedida', async () => {
    const { ctx } = await setup(noop, { ...FISHING, declared: ['preview', 'project.read'], granted: ['editor:preview'] });
    expect(await code(ctx.narrative.getDocument('/project'))).toBe('PERMISSION_DENIED');
    expect(await code(ctx.narrative.listScenes())).toBe('PERMISSION_DENIED');
    expect(await code(ctx.preview.start({}))).toBe('ok');
  });

  it('recusa capacidade concedida mas não declarada no manifesto', async () => {
    const { ctx } = await setup(noop, { ...FISHING, declared: [], granted: ['editor:project.read'] });
    expect(await code(ctx.narrative.listScenes())).toBe('PERMISSION_DENIED');
  });

  it('recusa assinar eventos do Preview sem `preview` e método desconhecido', async () => {
    const { pluginPeer } = await setup(noop, { ...FISHING, declared: [], granted: [] });
    expect(await code(pluginPeer.call('events.subscribe', 'preview.started', 's1'))).toBe('PERMISSION_DENIED');
    expect(await code(pluginPeer.call('fs.readFile', '/etc/passwd'))).toBe('NOT_FOUND');
    expect(await code(pluginPeer.call('constructor'))).toBe('NOT_FOUND');
  });
});

describe('leitura e edição do documento (§10.4)', () => {
  const full: PluginIdentity = {
    activities: ['fishing_game'], id: 'x.editor', namespace: 'x', declared: ['project.read', 'project.write', 'node_inspector', 'assets.read'], granted: ['project.read', 'project.write', 'node_inspector', 'assets.read'] };
  const noop: EditorExtensionModule = { activate() {} };

  it('lê cenas, variáveis e assets', async () => {
    const { ctx } = await setup(noop, full);
    const scenes = await ctx.narrative.listScenes();
    expect(scenes.some((s) => s.id === SCENE)).toBe(true);
    expect((await ctx.narrative.getScene(SCENE)).id).toBe(SCENE);
    expect((await ctx.narrative.listVariables()).some((v) => v.key === 'global.player_money')).toBe(true);
    expect((await ctx.assets.list({ type: 'background' })).length).toBeGreaterThan(0);
    expect(await code(ctx.narrative.getScene('nope'))).toBe('NOT_FOUND');
  });

  it('getDocument não devolve /project/build/signing', async () => {
    const { ctx, store } = await setup(noop, full);
    store.applyEdit([{ op: 'add', path: '/project/build/signing', value: { key: 'segredo' } }]);
    expect(await code(ctx.narrative.getDocument('/project/build/signing'))).toBe('FORBIDDEN_PATH');
    expect(JSON.stringify(await ctx.narrative.getDocument('/project'))).not.toContain('segredo');
  });

  it('applyEdit entra no undo como um passo; FORBIDDEN_PATH e CONFLICT recusam o patch inteiro', async () => {
    const { ctx, store } = await setup(noop, full);
    const path = `/scenes/${SCENE}/title`;
    const before = store.getDocument(path) as string;
    await ctx.narrative.applyEdit({ label: 'Renomear', patch: [{ op: 'test', path, value: before }, { op: 'replace', path, value: 'Novo' }] });
    expect(store.getDocument(path)).toBe('Novo');
    expect(store.getState().undoStack.at(-1)?.source).toBe('plugin');
    store.undo();
    expect(store.getDocument(path)).toBe(before);

    for (const p of ['/plugins/vnstudio.fishing/enabled', '/project/build', '/project/runtime', '/project/format_version', '/project/id']) {
      expect(await code(ctx.narrative.applyEdit({ patch: [{ op: 'test', path, value: before }, { op: 'replace', path, value: 'X' }, { op: 'add', path: p, value: 1 }] }))).toBe('FORBIDDEN_PATH');
    }
    expect(store.getDocument(path)).toBe(before);
    expect(await code(ctx.narrative.applyEdit({ patch: [{ op: 'test', path, value: 'velho' }, { op: 'replace', path, value: 'X' }] }))).toBe('CONFLICT');
    expect(await code(ctx.narrative.applyEdit({ patch: [{ op: 'replace', path, value: 'sem test' }] }))).toBe('INVALID_PATCH');
  });

  it('config.get/config.set usam a config do próprio plugin, com undo', async () => {
    const { ctx, store } = await setup(noop, { ...FISHING, id: 'vnstudio.fishing' });
    expect(await ctx.config.get()).toMatchObject({ show_tutorial: true });
    await ctx.config.set({ show_tutorial: false });
    expect(await ctx.config.get()).toEqual({ show_tutorial: false });
    store.undo();
    expect(await ctx.config.get()).toMatchObject({ show_tutorial: true });
  });

  it('registra inspetor de nó e renderiza no plugin; migrateConfig roda no plugin', async () => {
    const render = vi.fn(() => () => {});
    const { host, ctx } = await setup(
      {
        activate(c) {
          c.narrative.registerNodeInspector('fishing_game', { render });
        },
        migrateConfig: (cfg, from) => ({ ...(cfg as object), migratedFrom: from }),
      },
      full,
    );
    await tick();
    const hit = host.inspectorFor('x.fishing_game');
    expect(hit?.activityId).toBe('fishing_game');
    await hit!.connection.renderInspector({ activityId: 'fishing_game', scene: SCENE, node: 'n1', value: {} });
    expect(render).toHaveBeenCalledOnce();
    expect(await host.connections()[0]!.migrateConfig({ a: 1 }, '0.9.0')).toEqual({ a: 1, migratedFrom: '0.9.0' });
    expect(ctx.ids.newEntityId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('sandbox do iframe e testing', () => {
  it('srcdoc: CSP sem rede, sem allow-same-origin, e código do plugin não escapa do <script>', () => {
    expect(EXTENSION_SANDBOX).toBe('allow-scripts');
    expect(EXTENSION_CSP).toContain("default-src 'none'");
    expect(EXTENSION_CSP).toContain("connect-src 'none'");
    const html = buildSrcdoc();
    // o srcdoc é estático: o código do plugin nunca entra nele, então não há como escapar do <script>
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('alert');
    expect(html).toBe(buildSrcdoc());
    expect(EXTENSION_CSP).toContain(BOOT_HASH);
    expect(EXTENSION_CSP).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(EXTENSION_CSP).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(html).toContain('Content-Security-Policy');
  });

  it('a CSP do app (tauri.conf.json) lista o hash do bootstrap e blob:, sem unsafe-inline nos scripts', () => {
    const conf = JSON.parse(readFileSync(resolve(__dirname, '../../src-tauri/tauri.conf.json'), 'utf8')) as { app: { security: { csp: string } } };
    const scriptSrc = /script-src([^;]*)/.exec(conf.app.security.csp)?.[1] ?? '';
    expect(scriptSrc).toContain(`'${BOOT_HASH}'`);
    expect(scriptSrc).toContain('blob:');
    expect(scriptSrc).not.toContain("'unsafe-inline'");
  });

  it('createTestHost roda a extensão do fishing pela mesma bridge', async () => {
    const t = await createTestHost(fishing as EditorExtensionModule);
    await t.emit('node.selected', { scene: 's', node: 'n', type: 'plugin' });
    await t.runCommand('play_fishing_here');
    expect(t.calls.find((c) => c.method === 'preview.start')?.params).toEqual([{ scene: 's', node: 'n' }]);
    t.close();
  });
});
