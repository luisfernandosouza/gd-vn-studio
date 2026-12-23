import type { PluginManifest } from '@vnstudio/plugin-schema';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createLoopback } from '../../../sdk/editor/src/bridge';
import { connectExtension } from '../../../sdk/editor/src/client';
import { useI18n } from '../i18n';
import { commitInstall, planInstall } from '../plugin-manager/install';
import { readLock, updateLock } from '../plugin-manager/lock';
import { trustPlugin } from '../plugin-manager/manage';
import { useSelectionInfo } from '../navigation/selection-info';
import { readPluginManifests } from '../plugin-manager/manifests';
import { fishingManifest, makeIo, makeStore, netWithFishing, ROOT } from '../plugin-manager/test-support';
import { ExtensionsDock, type MountFrame } from './ExtensionsDock';
import { mountExtensionFrame } from './iframe';

useI18n.setState({ locale: 'pt-BR' });
afterEach(cleanup);

const shop = {
  ...fishingManifest,
  id: 'acme.shop',
  namespace: 'shop',
  name: 'Loja',
  version: '1.0.0',
  capabilities: { editor: ['commands', 'notifications', 'panels'] },
} as unknown as Record<string, unknown>;
const EDITOR_JS = 'export async function activate() {}';

async function setup() {
  const { net } = await netWithFishing([shop], { 'acme.shop': { 'editor/dist/index.js': EDITOR_JS } });
  const io = makeIo(net);
  const store = makeStore(io);
  const plan = await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'acme.shop' }, ROOT);
  await commitInstall(store, io, ROOT, plan, {});
  const manifests = await readPluginManifests(io, ROOT, store.getState().doc);
  return { io, store, manifests: manifests as ReadonlyMap<string, PluginManifest> };
}

/** Um iframe falso: a extensão roda no mesmo processo, ligada ao host por um transporte em memória. */
function fakeMount(seen: unknown[] = []) {
  const mounted: { pluginId: string; clientSource: string; pluginSource: string }[] = [];
  const mount: MountFrame = (_container, boot, onStatus) => {
    mounted.push(boot);
    const [pluginSide, hostSide] = createLoopback();
    // a conexão só começa depois que o host assumiu o transporte (no iframe real isso é o "lifecycle.loaded")
    setTimeout(() => {
      void connectExtension(
        pluginSide,
        {
          activate: async (ctx) => {
            ctx.events.on('node.selected', (p) => void seen.push(p));
            ctx.commands.register('hello', () => ctx.notifications.show('oi do plugin', 'info'));
          },
        },
        { pluginId: boot.pluginId, namespace: boot.namespace, createElement: () => document.createElement('div') },
      ).then(() => onStatus('ready'));
    }, 0);
    return { transport: hostSide, dispose() {} };
  };
  return { mount, mounted };
}

describe('doca de extensões (F4.3, #309)', () => {
  it('monta a extensão do plugin com o código do pacote e o cliente da bridge, e roda os comandos dela', async () => {
    const { io, store, manifests } = await setup();
    const { mount, mounted } = fakeMount();
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={mount} />);
    expect(await screen.findByText('em execução')).toBeInTheDocument();
    expect(mounted).toHaveLength(1);
    expect(mounted[0]?.pluginSource).toBe(EDITOR_JS);
    expect(mounted[0]?.clientSource).toContain('connectExtension');
    fireEvent.click(await screen.findByRole('button', { name: 'Executar hello' }));
    expect(await screen.findByText('Loja: oi do plugin')).toBeInTheDocument();
  });

  it('confirmar o plugin local inicia a extensão na hora, sem reabrir a doca (#401)', async () => {
    const { io, store, manifests } = await setup();
    await updateLock(io.fs, ROOT, (p) => {
      p['acme.shop']!.trust = 'local';
    });
    // projeto vindo de outra máquina: sem a confirmação que a instalação registrou
    await io.fs.removeFile(`${ROOT}/.vnstudio/plugin-trust.json`);
    const { mount, mounted } = fakeMount();
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={mount} />);
    expect(await screen.findByText(/não está rodando/)).toBeInTheDocument();
    expect(mounted).toHaveLength(0);
    await act(() => trustPlugin(io, ROOT, 'acme.shop'));
    expect(await screen.findByText('em execução')).toBeInTheDocument();
    expect(mounted).toHaveLength(1);
  });

  it('a extensão recebe node.selected, também do passo que já estava aberto (SDK §10.3)', async () => {
    const { io, store, manifests } = await setup();
    const seen: unknown[] = [];
    useSelectionInfo.getState().set({ scene: 'Cais', sceneId: 's1', step: { id: 'n1', n: 1, total: 2, type: 'plugin' } });
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount(seen).mount} />);
    await waitFor(() => expect(seen).toContainEqual({ scene: 's1', node: 'n1', type: 'plugin' }));
    act(() => useSelectionInfo.getState().set({ scene: 'Cais', sceneId: 's1', step: { id: 'n2', n: 2, total: 2, type: 'line' } }));
    await waitFor(() => expect(seen.at(-1)).toEqual({ scene: 's1', node: 'n2', type: 'line' }));
    act(() => useSelectionInfo.getState().set(null));
  });

  it('plugin sem a capacidade de editor concedida não executa', async () => {
    const { io, store, manifests } = await setup();
    store.applyEdit([{ op: 'add', path: '/plugins/acme.shop/grants/capabilities', value: [] }], { label: 'x' });
    const { mount, mounted } = fakeMount();
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={mount} />);
    expect(await screen.findByText(/não está rodando/)).toBeInTheDocument();
    expect(mounted).toHaveLength(0);
  });

  it('plugin desligado em plugins.json não executa', async () => {
    const { io, store, manifests } = await setup();
    store.applyEdit([{ op: 'add', path: '/plugins/acme.shop/enabled', value: false }], { label: 'x' });
    const { mount, mounted } = fakeMount();
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={mount} />);
    expect(await screen.findByText(/não está rodando/)).toBeInTheDocument();
    expect(mounted).toHaveLength(0);
  });

  it('sem plugin com extensão de editor, diz isso', async () => {
    const { io, store } = await setup();
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={new Map()} io={io} mount={fakeMount().mount} />);
    expect(await screen.findByText(/Nenhum plugin deste projeto tem uma extensão/)).toBeInTheDocument();
  });
});

describe('iframe sandbox (F4.3)', () => {
  it('cria o iframe com sandbox sem same-origin, CSP e o bootstrap estático; só manda o código quando ele avisa que carregou', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const status: string[] = [];
    const mounted = mountExtensionFrame(container, { pluginId: 'acme.shop', namespace: 'shop', clientSource: 'CLIENT', pluginSource: 'PLUGIN' }, (s) => status.push(s));
    const { iframe } = mounted;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.srcdoc).not.toContain('PLUGIN');
    expect(iframe.srcdoc).not.toContain('CLIENT');
    const posted: unknown[] = [];
    const win = iframe.contentWindow as Window;
    win.postMessage = ((m: unknown) => void posted.push(m)) as Window['postMessage'];
    // uma mensagem de outra janela nunca dispara o envio
    window.dispatchEvent(new MessageEvent('message', { data: { vn: 1, t: 'evt', method: 'lifecycle.loaded', params: [] }, source: window }));
    expect(posted).toHaveLength(0);
    window.dispatchEvent(new MessageEvent('message', { data: { vn: 1, t: 'evt', method: 'lifecycle.loaded', params: [] }, source: win }));
    expect(posted).toEqual([{ vn: 1, t: 'boot', pluginId: 'acme.shop', namespace: 'shop', clientSource: 'CLIENT', pluginSource: 'PLUGIN' }]);
    window.dispatchEvent(new MessageEvent('message', { data: { vn: 1, t: 'evt', method: 'lifecycle.failed', params: ['quebrou'] }, source: win }));
    expect(status).toEqual(['failed']);
    mounted.dispose();
    expect(container.querySelector('iframe')).toBeNull();
  });
});
