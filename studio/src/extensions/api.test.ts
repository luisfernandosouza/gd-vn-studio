// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createLoopback } from '../../../sdk/editor/src/bridge';
import { connectExtension } from '../../../sdk/editor/src/client';
import type { PluginContext } from '../../../sdk/editor/src/types';
import { commitInstall, planInstall } from '../plugin-manager/install';
import { readLock } from '../plugin-manager/lock';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from '../plugin-manager/test-support';
import { createExtensionHost, type ExtensionHostDeps, type PluginIdentity } from './host';
import { projectDeps } from './deps';

const manifest = {
  ...fishingManifest,
  id: 'dev.editor',
  namespace: 'devx',
  config_schema: { type: 'object', additionalProperties: false, properties: { speed: { type: 'integer', minimum: 1 } } },
};

const PLUGIN: PluginIdentity = {
  id: 'dev.editor',
  namespace: 'devx',
  declared: ['assets.read', 'assets.write', 'node_inspector', 'panels'],
  granted: ['assets.read', 'assets.write', 'node_inspector', 'panels'],
  activities: ['play'],
};

async function setup(extra: Partial<ExtensionHostDeps> = {}, withDeps = true, mute = false) {
  const { net } = await netWithFishing([manifest]);
  const io = makeIo(net);
  const store = makeStore(io);
  await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'dev.editor' }, ROOT), {});
  const manifests = new Map([['dev.editor', manifest as never]]);
  const host = createExtensionHost({ store, notify: () => {}, startPreview: async () => {}, ...(withDeps ? projectDeps({ store, io, root: ROOT, manifests }) : {}), ...extra }, { call: 30, command: 30 });
  const [pluginSide, hostSide] = createLoopback();
  const conn = host.connect(PLUGIN, hostSide);
  let ctx!: PluginContext;
  await connectExtension(pluginSide, { activate: (c) => void (ctx = c), ...(mute ? { deactivate: () => new Promise<void>(() => {}) } : {}) }, { pluginId: 'dev.editor', namespace: 'devx', createElement: () => ({}) as HTMLElement });
  return { io, store, host, conn, ctx };
}
const code = (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e: { code: string }) => e.code);
const tick = () => new Promise<void>((r) => setTimeout(r, 5));

describe('API do Editor SDK ligada ao projeto (§10.3)', () => {
  it('config.set só grava um objeto que segue o config_schema', async () => {
    const { ctx, store } = await setup();
    await ctx.config.set({ speed: 2 });
    for (const bad of ['nem objeto é', { speed: 0 }, { outro: 1 }, [1]]) expect(await code(ctx.config.set(bad))).toBe('INVALID_PATCH');
    expect((store.getState().doc.plugins['dev.editor'] as { config: unknown }).config).toEqual({ speed: 2 });
  });

  it('schemas.validate acha problemas nos schemas do plugin e das specs; desconhecido é erro', async () => {
    const { ctx } = await setup();
    expect(await ctx.schemas.validate('config_schema', { speed: 0 })).toHaveLength(1);
    expect(await ctx.schemas.validate('config_schema', { speed: 3 })).toEqual([]);
    expect((await ctx.schemas.validate('scene.schema.json', {})).length).toBeGreaterThan(0);
    expect(await code(ctx.schemas.validate('nada.schema.json', {}))).toBe('NOT_FOUND');
    expect(await code(ctx.schemas.validate('activities/x/params_schema', {}))).toBe('NOT_FOUND');
    const bare = await setup({}, false);
    expect(await code(bare.ctx.schemas.validate('config_schema', {}))).toBe('NOT_FOUND');
  });

  it('assets.import grava o arquivo e o asset, e getUrl devolve os bytes como data:', async () => {
    const { ctx, store } = await setup();
    const file = new File([new Uint8Array([1, 2, 3])], 'isca.png', { type: 'image/png' });
    await ctx.assets.import(file, { id: 'img/isca', type: 'image' });
    expect((store.getState().doc.assets as Record<string, unknown>)['img/isca']).toEqual({ path: 'images/plugins/isca.png', type: 'image' });
    expect(await ctx.assets.getUrl('img/isca')).toBe('data:image/png;base64,AQID');
    expect(await code(ctx.assets.import(file, { id: 'img/isca', type: 'image' }))).toBe('INVALID_PATCH');
    expect(await code(ctx.assets.import(new File([], '../fora.png'), { id: 'img/fora', type: 'image' }))).toBe('INVALID_PATCH');
    expect(await code(ctx.assets.import(file, { id: '../x y', type: 'image' }))).toBe('INVALID_PATCH');
  });

  it('inspetor só para atividade do próprio manifesto', async () => {
    const { ctx, host } = await setup();
    ctx.narrative.registerNodeInspector('um.jogo', { render: () => {} });
    ctx.narrative.registerNodeInspector('play', { render: () => {} });
    await tick();
    expect(host.inspectorFor('um.jogo')).toBeNull();
    expect(host.inspectorFor('devx.play')?.activityId).toBe('play');
  });

  it('getUrl não sai de assets/', async () => {
    const { ctx, store } = await setup();
    for (const [n, path] of ['../../segredo.txt', '/etc/passwd', 'a\\b', 'c:/x', 'images/../../x'].entries()) {
      store.applyEdit([{ op: 'add', path: `/assets/fora_${n}`, value: { path, type: 'other' } }], { label: 'x' });
      expect(await code(ctx.assets.getUrl(`fora_${n}`))).toBe('INVALID_PATCH');
    }
  });

  it('imports ao mesmo tempo não se sobrescrevem; tipo que não combina é recusado', async () => {
    const { ctx, io } = await setup();
    const file = (byte: number) => new File([new Uint8Array([byte])], 'isca.png');
    await Promise.all([ctx.assets.import(file(1), { id: 'a', type: 'image' }), ctx.assets.import(file(2), { id: 'b', type: 'image' })]);
    expect(await ctx.assets.getUrl('a')).toBe('data:image/png;base64,AQ==');
    expect(await ctx.assets.getUrl('b')).toBe('data:image/png;base64,Ag==');
    const same = await Promise.all([1, 2].map((n) => code(ctx.assets.import(file(n), { id: 'c', type: 'image' }))));
    expect(same.sort()).toEqual(['INVALID_PATCH', 'ok']);
    expect(await code(ctx.assets.import(new File([], 'som.ogg'), { id: 'd', type: 'image' }))).toBe('INVALID_PATCH');
    expect(await io.fs.exists(`${ROOT}/assets/images/plugins/isca.png`)).toBe(true);
  });

  it('inspetor registrado com o id completo desenha', async () => {
    const { ctx, host, conn } = await setup();
    const calls: string[] = [];
    ctx.narrative.registerNodeInspector('devx.play', { render: () => void calls.push('render') });
    await tick();
    await conn.renderInspector({ activityId: host.inspectorFor('devx.play')!.activityId, scene: 's', node: 'n', value: {} });
    expect(calls).toEqual(['render']);
  });

  it('registro recusado vira aviso de erro', async () => {
    const notices: string[] = [];
    const { ctx } = await setup({ notify: (_id, message, level) => void notices.push(`${level}: ${message}`) });
    ctx.narrative.registerNodeInspector('um.jogo', { render: () => {} });
    ctx.commands.register('oi', () => {});
    await tick();
    expect(notices).toHaveLength(2);
    expect(notices.every((n) => n.startsWith('error: '))).toBe(true);
  });

  it('extensão que não responde não prende o close', async () => {
    const { conn } = await setup({}, true, true);
    await conn.close();
    expect(await code(conn.renderPanel('p'))).toBe('TIMEOUT');
  });
});
