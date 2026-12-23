// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitInstall, planInstall } from '../src/plugin-manager/install';
import { readLock } from '../src/plugin-manager/lock';
import { setPluginEnabled } from '../src/plugin-manager/manage';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from '../src/plugin-manager/test-support';
import { buildPluginPacks, collectPreviewPlugins, PREVIEW_PLUGINS_DIR } from './plugin-packs';

async function installed() {
  const { net } = await netWithFishing([fishingManifest]);
  const io = makeIo(net);
  const store = makeStore(io);
  await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT), {});
  const built: string[] = [];
  const pack = async (root: string, name: string): Promise<void> => {
    built.push(name);
    await io.fs.writeText(`${root}/${PREVIEW_PLUGINS_DIR}/${name}.pck`, 'pck');
  };
  return { io, store, built, pack };
}

describe('pacotes dos plugins no Preview (PP §1.3)', () => {
  it('um plugin do catálogo vira um pacote, refeito só quando o conteúdo muda', async () => {
    const { io, store, built, pack } = await installed();
    const found = await collectPreviewPlugins(io, ROOT, store.getState().doc.plugins);
    expect(found.skipped).toEqual([]);
    expect(found.plugins.map((p) => [p.namespace, p.trusted])).toEqual([['fishing', true]]);
    const packs = await buildPluginPacks(io, ROOT, found.plugins, pack);
    expect(packs.fishing).toMatch(/^fishing-[0-9a-f]{16}\.pck$/);
    await buildPluginPacks(io, ROOT, found.plugins, pack);
    expect(built).toHaveLength(1);
    found.plugins[0]!.files.set('runtime/novo.gd', new TextEncoder().encode('extends Node\n'));
    expect((await buildPluginPacks(io, ROOT, found.plugins, pack)).fishing).not.toBe(packs.fishing);
    expect(built).toHaveLength(2);
  });

  it('plugin sem confirmação não é empacotado, e desativado não entra', async () => {
    const { io, store, built, pack } = await installed();
    const found = await collectPreviewPlugins(io, ROOT, store.getState().doc.plugins);
    expect(await buildPluginPacks(io, ROOT, found.plugins.map((p) => ({ ...p, trusted: false })), pack)).toEqual({});
    expect(built).toEqual([]);
    await setPluginEnabled(store, io, ROOT, 'vnstudio.fishing', false);
    expect((await collectPreviewPlugins(io, ROOT, store.getState().doc.plugins)).plugins).toEqual([]);
  });
});
