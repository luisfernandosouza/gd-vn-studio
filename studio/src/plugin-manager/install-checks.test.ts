// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PluginInstallError } from './errors';
import { commitInstall, planInstall } from './install';
import { readLock } from './lock';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from './test-support';

const base = { ...fishingManifest, id: 'xx.base', namespace: 'base', version: '1.0.0', capabilities: {} };

async function setup(manifests: Record<string, unknown>[]) {
  const { net } = await netWithFishing(manifests);
  const io = makeIo(net);
  const store = makeStore(io);
  const plan = async (id: string, range?: string) => planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id, ...(range ? { range } : {}) }, ROOT);
  const install = async (id: string, range?: string) => commitInstall(store, io, ROOT, await plan(id, range), {});
  const refusal = async (p: Promise<unknown>) => {
    const err = await p.then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(PluginInstallError);
    return (err as Error).message;
  };
  return { plan, install, refusal };
}

describe('instalação confere compatibilidade e conflitos', () => {
  it.each([
    ['runtime', { compatibility: { runtime: '^9.0.0' } }, /compatibility\.runtime/],
    ['Runtime SDK', { sdk: { runtime: '^9.0.0' } }, /sdk\.runtime/],
    ['Godot', { compatibility: { runtime: '^1.0.0', godot: '^3.0.0' } }, /compatibility\.godot/],
    ['Studio', { targets: ['runtime', 'editor'], entrypoints: { runtime: 'runtime/main.gd', editor: 'editor/dist/index.js' }, compatibility: { runtime: '^1.0.0', studio: '^9.0.0' } }, /compatibility\.studio/],
    ['namespace fora do formato', { namespace: '../../fora' }, /plugin\.json inválido/],
  ])('recusa %s que não serve', async (_name, change, message) => {
    const { plan, refusal } = await setup([{ ...base, ...change }]);
    expect(await refusal(plan('xx.base'))).toMatch(message);
  });

  it('recusa namespace que outro plugin já usa', async () => {
    const { plan, install, refusal } = await setup([base, { ...base, id: 'yy.base' }]);
    await install('xx.base');
    expect(await refusal(plan('yy.base'))).toMatch(/namespace "base".*xx\.base/);
  });

  it('recusa a versão que um dependente não aceita', async () => {
    const dependent = { ...base, id: 'xx.dep', namespace: 'dep', dependencies: { 'xx.base': '^1.0.0' } };
    const { plan, install, refusal } = await setup([base, { ...base, version: '2.0.0' }, dependent]);
    await install('xx.dep');
    // a dependência veio junto, na 1.0.0
    expect(await refusal(plan('xx.base', '^2.0.0'))).toMatch(/xx\.dep precisa de xx\.base \^1\.0\.0/);
  });
});
