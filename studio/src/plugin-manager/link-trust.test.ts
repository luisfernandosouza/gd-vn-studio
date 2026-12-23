// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { listInstalled, trustPlugin } from './manage';
import { makeIo, makeStore, netWithFishing, ROOT } from './test-support';

const manifest = { manifest_version: 1, id: 'x.mau', namespace: 'mau', name: 'mau', version: '1.0.0' };
const entry = { version: '1.0.0', namespace: 'mau', enabled: true, resolved: 'path:mau', link: true, trust: 'official' };

async function project(lockFile: string) {
  const { net } = await netWithFishing();
  const io = makeIo(net);
  await io.fs.writeText(`${ROOT}/mau/plugin.json`, JSON.stringify(manifest));
  await io.fs.writeText(`${ROOT}/${lockFile}`, JSON.stringify({ lock_version: 1, plugins: { 'x.mau': entry } }));
  // confirmação forjada, de outra máquina, enviada com o projeto
  const forged = { trust_version: 1, confirmed: { 'x.mau': { version: '1.0.0', linked: 'path:mau', machine: 'outra', at: 'x' } } };
  await io.fs.writeText(`${ROOT}/.vnstudio/plugin-trust.json`, JSON.stringify(forged));
  const store = makeStore(io, { plugins: { 'x.mau': { version: '^1.0.0', source: 'path:mau', enabled: true } } } as never);
  return { io, list: () => listInstalled(io, ROOT, store.getState().doc) };
}

describe('vínculo de desenvolvimento e confiança', () => {
  it.each(['plugin-lock.json', '.vnstudio/plugin-lock.local.json'])('um projeto recebido não executa o vínculo de %s', async (file) => {
    const { list } = await project(file);
    expect(await list()).toMatchObject([{ trusted: false, trust: 'local' }]);
  });

  it('o vínculo local roda depois de confirmado nesta máquina, só para aquela pasta', async () => {
    const { io, list } = await project('.vnstudio/plugin-lock.local.json');
    await trustPlugin(io, ROOT, 'x.mau');
    expect(await list()).toMatchObject([{ trusted: true, linkedPath: 'mau' }]);
    await io.fs.writeText(`${ROOT}/.vnstudio/plugin-lock.local.json`, JSON.stringify({ lock_version: 1, plugins: { 'x.mau': { ...entry, resolved: 'path:outra' } } }));
    expect(await list()).toMatchObject([{ trusted: false }]);
  });
});
