// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PluginInstallError } from './errors';
import { commitInstall, planInstall } from './install';
import { readLock } from './lock';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from './test-support';

const v1 = { ...fishingManifest, id: 'xx.base', namespace: 'base', version: '1.0.0', capabilities: { runtime: ['scenes.request'] } };
const v3 = {
  ...v1,
  version: '3.0.0',
  config_migrations: [
    { from_major: 2, destructive: true, ops: [{ op: 'remove', path: '/old' }] },
    { from_major: 1, ops: [{ op: 'move', from: '/rod', path: '/tool' }, { op: 'replace', path: '/absent', value: 1 }] },
    { from_major: 3, ops: [{ op: 'add', path: '/future', value: 1 }] },
  ],
};

interface Entry {
  version: string;
  grants: { scenes: string[] };
  config: Record<string, unknown>;
}

async function setup(next: Record<string, unknown>, config: Record<string, unknown>) {
  const { net } = await netWithFishing([v1, next]);
  const io = makeIo(net);
  const store = makeStore(io);
  const plan = async (range: string) => planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'xx.base', range }, ROOT);
  await commitInstall(store, io, ROOT, await plan('^1.0.0'), {});
  store.applyEdit(
    [
      { op: 'add', path: '/plugins/xx.base/grants/scenes', value: ['s1'] },
      { op: 'add', path: '/plugins/xx.base/config', value: config },
    ],
    { label: 'x' },
  );
  const entry = () => store.getState().doc.plugins['xx.base'] as unknown as Entry;
  return { io, store, plan, entry };
}

describe('atualização de plugin', () => {
  it('mantém as cenas concedidas e converte a config num salto de MAJOR, com confirmação', async () => {
    const { io, store, plan, entry } = await setup(v3, { rod: 'bamboo', old: 'x', keep: 2 });
    const next = await plan('^3.0.0');
    expect(next.items[0]!.destructive).toBe(true);
    await expect(commitInstall(store, io, ROOT, next, {})).rejects.toBeInstanceOf(PluginInstallError);
    expect(entry().version).toBe('^1.0.0');
    await commitInstall(store, io, ROOT, next, {}, new Set(['xx.base']));
    expect(entry().config).toEqual({ tool: 'bamboo', keep: 2 });
    expect(entry().grants.scenes).toEqual(['s1']);
  });

  it('não pede confirmação quando não há config a perder', async () => {
    const { plan } = await setup(v3, {});
    expect((await plan('^3.0.0')).items[0]!.destructive).toBe(false);
  });

  it('recusa antes do diálogo a migração que não se aplica', async () => {
    const broken = { ...v1, version: '2.0.0', config_migrations: [{ from_major: 1, ops: [{ op: 'add', path: '/a/b/c', value: 1 }] }] };
    const { plan, entry } = await setup(broken, { rod: 'x' });
    await expect(plan('^2.0.0')).rejects.toThrow(/não consegue converter a configuração/);
    expect(entry().config).toEqual({ rod: 'x' });
  });
});
