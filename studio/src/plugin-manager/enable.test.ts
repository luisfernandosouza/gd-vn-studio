// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitInstall, planInstall } from './install';
import { readLock } from './lock';
import { listInstalled, setPluginEnabled } from './manage';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from './test-support';

const base = { ...fishingManifest, id: 'xx.base', namespace: 'base', capabilities: {} };
const dependent = { ...base, id: 'xx.dep', namespace: 'dep', dependencies: { 'xx.base': '^1.0.0' } };

describe('ativar e desativar plugins', () => {
  it('não desativa o que outro ativo precisa nem ativa sem a dependência, e o lock acompanha', async () => {
    const { net } = await netWithFishing([base, dependent]);
    const io = makeIo(net);
    const store = makeStore(io);
    await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'xx.dep' }, ROOT), {});
    const set = (id: string, on: boolean) => setPluginEnabled(store, io, ROOT, id, on);
    const state = async () => Object.fromEntries((await listInstalled(io, ROOT, store.getState().doc)).map((p) => [p.id, p.enabled]));

    await expect(set('xx.base', false)).rejects.toThrow(/xx\.dep precisam de xx\.base/);
    await set('xx.dep', false);
    await set('xx.base', false);
    expect(await state()).toEqual({ 'xx.base': false, 'xx.dep': false });
    expect((await readLock(io.fs, ROOT)).plugins['xx.dep']?.enabled).toBe(false);
    await expect(set('xx.dep', true)).rejects.toThrow(/Ative antes xx\.base/);
    await set('xx.base', true);
    await set('xx.dep', true);
    expect(await state()).toEqual({ 'xx.base': true, 'xx.dep': true });
  });
});
