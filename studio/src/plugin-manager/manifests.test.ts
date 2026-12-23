import { describe, expect, it } from 'vitest';
import { readExternalFiles } from '../validation/external';
import { manifestDirs } from '../validation/files';
import { validateDocument } from '../validation/engine';
import { loadValidatorSpecs } from '../validation/specs';
import { loadPluginVariables } from '../variables/plugins';
import { commitInstall, planInstall } from './install';
import { readLock } from './lock';
import { readPluginManifest, readPluginManifests } from './manifests';
import { fishingManifest, makeIo, makePackage, makeStore, netWithFishing, ROOT } from './test-support';

// F2.2 (#238): o Studio lê o manifesto de plugins de catálogo, GitHub e pacote para validar de verdade.

async function installFishing() {
  const { net } = await netWithFishing();
  const io = makeIo(net);
  const store = makeStore(io);
  const plan = await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT);
  await commitInstall(store, io, ROOT, plan, {});
  return { io, store };
}

describe('manifestos de plugins instalados', () => {
  it('plugin de catálogo: o manifesto vem do lock e do cache', async () => {
    const { io, store } = await installFishing();
    const m = await readPluginManifest(io, ROOT, 'vnstudio.fishing', store.getState().doc.plugins['vnstudio.fishing'] as { source: string });
    expect(m).toMatchObject({ id: 'vnstudio.fishing', namespace: 'fishing' });
    expect([...(await readPluginManifests(io, ROOT, store.getState().doc)).keys()]).toEqual(['vnstudio.fishing']);
  });

  it('pasta path: (também a embutida) e plugin sem manifesto à mão', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    await io.fs.writeText(`${ROOT}/vendor/dev/plugin.json`, JSON.stringify({ ...fishingManifest, id: 'acme.dev', namespace: 'dev' }));
    await io.fs.writeText(`${ROOT}/vendor/emb/vn_plugins/emb/plugin.json`, JSON.stringify({ ...fishingManifest, id: 'acme.emb', namespace: 'emb' }));
    expect(await readPluginManifest(io, ROOT, 'acme.dev', { source: 'path:vendor/dev' })).toMatchObject({ namespace: 'dev' });
    expect(await readPluginManifest(io, ROOT, 'acme.emb', { source: 'path:vendor/emb' })).toMatchObject({ namespace: 'emb' });
    expect(await readPluginManifest(io, ROOT, 'acme.nada', { source: 'catalog:official' })).toBeUndefined();
  });
});

describe('validação com o manifesto de plugin de catálogo', () => {
  it('sem o manifesto vira W004; com ele o validador confere de verdade', async () => {
    const { io, store } = await installFishing();
    const doc = store.getState().doc;
    const specs = await loadValidatorSpecs();
    const without = validateDocument(specs, { doc, root: ROOT, external: await readExternalFiles(io.fs, ROOT, doc) });
    expect(without.map((p) => p.code)).toContain('W004');

    const external = await readExternalFiles(io.fs, ROOT, doc, io);
    expect(manifestDirs(ROOT, external)).toEqual([`${ROOT}/.vnstudio/manifests/vnstudio.fishing`]);
    const withManifest = validateDocument(specs, { doc, root: ROOT, external });
    expect(withManifest.map((p) => p.code)).not.toContain('W004');
  });

  it('com o manifesto, a atividade do plugin deixa de ser "não declarada" (P002)', async () => {
    const manifest = { ...fishingManifest, id: 'acme.extra', namespace: 'extra', activities: [{ id: 'play', name: 'Jogar', outcomes: ['win'], outcome_labels: { win: 'Ganhou' } }] };
    const { net } = await netWithFishing([manifest]);
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'acme.extra' }, ROOT);
    await commitInstall(store, io, ROOT, plan, {});
    store.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/0', value: { id: 'a1', type: 'plugin', activity: 'extra.play', outcomes: { win: 'n' } } }], { label: 'x' });
    const doc = store.getState().doc;
    const specs = await loadValidatorSpecs();
    const without = validateDocument(specs, { doc, root: ROOT, external: await readExternalFiles(io.fs, ROOT, doc) });
    expect(without.map((p) => p.code)).toContain('P002');
    const withManifest = validateDocument(specs, { doc, root: ROOT, external: await readExternalFiles(io.fs, ROOT, doc, io) });
    expect(withManifest.map((p) => p.code)).not.toContain('P002');
  });
});

describe('variáveis de plugin de pacote e de catálogo', () => {
  it('lista as variáveis do manifesto de um .vnplugin do cache', async () => {
    const manifest = { ...fishingManifest, variables: [{ key: 'catch', type: 'integer', default: 0 }] };
    const { net } = await netWithFishing([{ ...manifest, id: 'acme.extra', namespace: 'extra', version: '1.0.0' }]);
    const io = makeIo(net);
    const store = makeStore(io);
    const plan = await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'acme.extra' }, ROOT);
    await commitInstall(store, io, ROOT, plan, {});
    const list = await loadPluginVariables(io.fs, ROOT, store.getState().doc.plugins, 'pt-BR', io);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ pluginId: 'acme.extra', namespace: 'extra' });
    expect(list[0]?.variables).toHaveLength(1);
    void makePackage;
  });
});
