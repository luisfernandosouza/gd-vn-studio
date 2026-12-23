import type { PluginManifest } from '@vnstudio/plugin-schema';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createLoopback } from '../../../sdk/editor/src/bridge';
import { connectExtension } from '../../../sdk/editor/src/client';
import type { EditorExtensionModule, PluginContext } from '../../../sdk/editor/src/types';
import { usePreviewStore } from '../../preview/store';
import type { PreviewSession } from '../../preview/session';
import { addPendingMigration, readPendingMigrations } from '../plugin-manager/pending-migrations';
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
  activities: [{ id: 'fishing_game', name: 'Pescaria', params_schema: { type: 'object' }, outcomes: ['won'], default_outcome: 'won' }],
  version: '1.0.0',
  capabilities: { editor: ['commands', 'notifications', 'panels', 'preview', 'node_inspector'] },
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
function fakeMount(seen: unknown[] = [], extra: (ctx: PluginContext) => void = () => {}, module: Partial<EditorExtensionModule> = {}) {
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
            extra(ctx);
          },
          ...module,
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

  it('a extensão recebe os eventos do Studio (§10.4)', async () => {
    const { io, store, manifests } = await setup();
    const got: string[] = [];
    const listen = (ctx: PluginContext) => {
      for (const e of ['project.opened', 'project.saved', 'scene.selected', 'selection.changed', 'preview.started', 'preview.stopped'] as const) ctx.events.on(e, () => void got.push(e));
    };
    let runState = 'IDLE';
    const listeners = new Set<() => void>();
    usePreviewStore.getState().setSession({ getSnapshot: () => ({ runState }), subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)), onStateChanged: () => () => {} } as unknown as PreviewSession);
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount([], listen).mount} />);
    await waitFor(() => expect(got).toContain('project.opened'));
    act(() => useSelectionInfo.getState().set({ scene: 'Cais', sceneId: 's1', step: null }));
    await waitFor(() => expect(got).toEqual(expect.arrayContaining(['scene.selected', 'selection.changed'])));
    act(() => store.setState({ saveStatus: 'saving' }));
    act(() => store.setState({ saveStatus: 'saved' }));
    for (const state of ['RUNNING', 'IDLE']) {
      runState = state;
      act(() => listeners.forEach((l) => l()));
    }
    await waitFor(() => expect(got).toEqual(expect.arrayContaining(['project.saved', 'preview.started', 'preview.stopped'])));
    act(() => useSelectionInfo.getState().set(null));
    usePreviewStore.getState().setSession(null);
  });

  it('mudança de variável no Preview chega a preview.onStateChanged', async () => {
    const { io, store, manifests } = await setup();
    const got: unknown[] = [];
    let send: (changes: unknown[]) => void = () => {};
    usePreviewStore.getState().setSession({
      getSnapshot: () => ({ runState: 'RUNNING' }),
      subscribe: () => () => {},
      onStateChanged: (cb: (c: unknown[]) => void) => ((send = cb), () => {}),
    } as unknown as PreviewSession);
    const listen = (ctx: PluginContext) => void ctx.preview.onStateChanged((c) => void got.push(...c));
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount([], listen).mount} />);
    await screen.findByText('em execução');
    act(() => send([{ key: 'global.money', old: 1, new: 2 }]));
    await waitFor(() => expect(got).toEqual([{ key: 'global.money', old: 1, new: 2 }]));
    usePreviewStore.getState().setSession(null);
  });

  it('atualização de MAJOR: migrateConfig roda quando a extensão sobe e a config é gravada', async () => {
    const { io, store, manifests } = await setup();
    store.applyEdit([{ op: 'add', path: '/plugins/acme.shop/config', value: { velho: 1 } }], { label: 'x' });
    await addPendingMigration(io.fs, ROOT, 'acme.shop', '0.9.0');
    const seen: unknown[] = [];
    const module = { migrateConfig: (old: unknown, from: string) => (seen.push(from), { novo: (old as { velho: number }).velho }) };
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount([], undefined, module).mount} />);
    await waitFor(() => expect((store.getState().doc.plugins['acme.shop'] as { config?: unknown }).config).toEqual({ novo: 1 }));
    expect(seen).toEqual(['0.9.0']);
    await waitFor(async () => expect(await readPendingMigrations(io.fs, ROOT)).toEqual({}));
  });

  it('migrateConfig que falha continua pendente', async () => {
    const { io, store, manifests } = await setup();
    await addPendingMigration(io.fs, ROOT, 'acme.shop', '0.9.0');
    const module = { migrateConfig: () => { throw new Error('quebrou'); } };
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount([], undefined, module).mount} />);
    expect(await screen.findByText(/quebrou/)).toBeInTheDocument();
    expect(await readPendingMigrations(io.fs, ROOT)).toEqual({ 'acme.shop': '0.9.0' });
  });

  it('o passo de atividade selecionado abre o inspetor do plugin e o descarta ao sair (§10.3)', async () => {
    const { io, store, manifests } = await setup();
    const [scene, data] = Object.entries(store.getState().doc.scenes)[0]!;
    const count = (data as { nodes: unknown[] }).nodes.length;
    store.applyEdit([{ op: 'add', path: `/scenes/${scene}/nodes/${count}`, value: { id: 'n_insp', type: 'plugin', activity: 'shop.fishing_game' } }], { label: 'x' });
    const calls: string[] = [];
    const register = (ctx: PluginContext) =>
      void ctx.narrative.registerNodeInspector('fishing_game', { render: (_el, input) => (calls.push(`render ${input.node}`), () => void calls.push('dispose')) });
    render(<ExtensionsDock store={store} fs={io.fs} root={ROOT} manifests={manifests} io={io} mount={fakeMount([], register).mount} />);
    await screen.findByText('em execução');
    act(() => useSelectionInfo.getState().set({ scene: 'Cais', sceneId: scene, step: { id: 'n_insp', n: 1, total: 2, type: 'plugin' } }));
    await waitFor(() => expect(calls).toContain('render n_insp'));
    act(() => useSelectionInfo.getState().set(null));
    await waitFor(() => expect(calls).toContain('dispose'));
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
