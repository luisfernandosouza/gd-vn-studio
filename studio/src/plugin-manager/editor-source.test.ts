import { describe, expect, it } from 'vitest';
import { readEditorSource } from './editor-source';
import { fishingManifest, makeIo, netWithFishing, ROOT } from './test-support';

const JS = 'export async function activate() {}';

describe('código da Editor Extension do plugin (F4.3)', () => {
  it('pasta path: (solta e embutida) e pacote .vnplugin do projeto', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    await io.fs.writeText(`${ROOT}/vendor/dev/editor/dist/index.js`, JS);
    await io.fs.writeText(`${ROOT}/vendor/emb/vn_plugins/emb/editor/dist/index.js`, JS);
    expect(await readEditorSource(io, ROOT, 'acme.dev', { source: 'path:vendor/dev' })).toBe(JS);
    expect(await readEditorSource(io, ROOT, 'acme.emb', { source: 'path:vendor/emb' })).toBe(JS);
    expect(await readEditorSource(io, ROOT, 'acme.nada', { source: 'path:vendor/nada' })).toBeUndefined();
    expect(await readEditorSource(io, ROOT, 'acme.cat', { source: 'catalog:official' })).toBeUndefined();
  });

  it('plugin de catálogo: lê editor/dist/index.js do pacote no cache; sem o arquivo, não há extensão', async () => {
    const withEditor = { ...fishingManifest, id: 'acme.with', namespace: 'with', version: '1.0.0' };
    const without = { ...fishingManifest, id: 'acme.without', namespace: 'without', version: '1.0.0' };
    const { net } = await netWithFishing([withEditor, without], { 'acme.with': { 'editor/dist/index.js': JS } });
    const io = makeIo(net);
    const { commitInstall, planInstall } = await import('./install');
    const { readLock } = await import('./lock');
    const { makeStore } = await import('./test-support');
    const store = makeStore(io);
    for (const id of ['acme.with', 'acme.without']) {
      await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id }, ROOT), {});
    }
    const doc = store.getState().doc.plugins as Record<string, { source: string }>;
    expect(await readEditorSource(io, ROOT, 'acme.with', doc['acme.with'])).toBe(JS);
    expect(await readEditorSource(io, ROOT, 'acme.without', doc['acme.without'])).toBeUndefined();
  });
});
