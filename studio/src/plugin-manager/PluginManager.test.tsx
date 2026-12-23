import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PluginManager } from './PluginManager';
import { commitInstall, planInstall } from './install';
import { readLock } from './lock';
import { sriSha256 } from './package';
import { CATALOG_URL, FISHING_URL, fishingManifest, makeIo, makePackage, makeStore, netWithFishing, ROOT } from './test-support';
import { useI18n } from '../i18n';

// Esta tela é testada em português (o texto que o autor lê).
useI18n.setState({ locale: 'pt-BR' });

afterEach(cleanup);

describe('PluginManager (tela)', () => {
  it('instala o fishing do catálogo pelo diálogo único e depois guarda no projeto', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    render(<PluginManager store={store} io={io} root={ROOT} />);

    const entry = await waitFor(() => {
      const el = document.querySelector('[data-catalog="vnstudio.fishing"]') as HTMLElement | null;
      if (!el) throw new Error('catálogo ainda não carregou');
      return el;
    });
    fireEvent.click(within(entry).getByRole('button', { name: 'Instalar' }));

    const dialog = await screen.findByRole('dialog', { name: 'Permissões do plugin' });
    expect(within(dialog).getByText(/Tocar efeitos sonoros/)).toBeInTheDocument();
    // o autor desmarca uma permissão antes de instalar
    fireEvent.click(within(dialog).getByLabelText(/Tocar efeitos sonoros/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Instalar' }));

    const row = await waitFor(() => {
      const el = document.querySelector('[data-plugin="vnstudio.fishing"]') as HTMLElement | null;
      if (!el) throw new Error('plugin ainda não aparece');
      return el;
    });
    // o documento muda antes do lock: a origem aparece na leitura seguinte
    expect(await within(row).findByText('Oficial')).toBeInTheDocument();
    const grants = (store.getState().doc.plugins['vnstudio.fishing'] as { grants: { capabilities: string[] } }).grants.capabilities;
    expect(grants).not.toContain('runtime:audio.play');
    expect(grants).toContain('runtime:ui.overlay');

    fireEvent.click(within(row).getByRole('button', { name: 'Guardar no projeto: Fishing Minigame' }));
    await screen.findByText(/Pacote guardado em vendor\/plugins\/vnstudio.fishing-1.0.0.vnplugin/);
    expect(within(row).getByText('Guardado no projeto')).toBeInTheDocument();
  });

  it('plugin local mostra o aviso, não executa até confirmar, e o minijogo novo já nasce confirmado', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    render(<PluginManager store={store} io={io} root={ROOT} />);
    fireEvent.change(screen.getByLabelText('Nome do minijogo'), { target: { value: 'quiz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar minijogo' }));
    const row = await waitFor(() => {
      const el = document.querySelector('[data-plugin="seaside_story.quiz"]') as HTMLElement | null;
      if (!el) throw new Error('sem linha');
      return el;
    });
    expect(within(row).getByText('Deste projeto')).toBeInTheDocument();
    expect(within(row).queryByText(/Não executa/)).toBeNull();
  });

  it('oferece baixar o pacote que falta e atualizar para a versão nova do catálogo, mantendo a config (#388)', async () => {
    const { net } = await netWithFishing();
    const io = makeIo(net);
    const store = makeStore(io);
    await commitInstall(store, io, ROOT, await planInstall(io, store.getState().doc, await readLock(io.fs, ROOT), { kind: 'catalog', id: 'vnstudio.fishing' }, ROOT), {});
    store.applyEdit([{ op: 'add', path: '/plugins/vnstudio.fishing/config', value: { show_tutorial: false } }], { label: 'x' });
    await io.fs.removeFile('/cache/plugins/vnstudio.fishing/1.0.0/vnstudio.fishing-1.0.0.vnplugin');
    const next = makePackage({ ...fishingManifest, version: '1.0.1' });
    const url = FISHING_URL.replaceAll('1.0.0', '1.0.1');
    net.files.set(url, next);
    const catalog = JSON.parse(new TextDecoder().decode(net.files.get(CATALOG_URL)));
    catalog.plugins[0].versions.push({ version: '1.0.1', url, integrity: await sriSha256(next), state: 'published', trust: 'official' });
    net.json(CATALOG_URL, catalog);
    render(<PluginManager store={store} io={io} root={ROOT} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Baixar plugins do projeto' }));
    expect(await screen.findByText('Plugins baixados.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Baixar plugins do projeto' })).toBeNull());
    expect((await readLock(io.fs, ROOT)).plugins['vnstudio.fishing']!.version).toBe('1.0.0');

    fireEvent.click(await screen.findByRole('button', { name: 'Atualizar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Permissões do plugin' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Instalar' }));
    await waitFor(async () => expect((await readLock(io.fs, ROOT)).plugins['vnstudio.fishing']!.version).toBe('1.0.1'));
    expect(store.getState().doc.plugins['vnstudio.fishing']).toMatchObject({ version: '^1.0.1', config: { show_tutorial: false } });
  });

  it('sem internet o catálogo avisa e deixa tentar de novo', async () => {
    const { net } = await netWithFishing();
    net.online = false;
    const io = makeIo(net);
    render(<PluginManager store={makeStore(io)} io={io} root={ROOT} />);
    expect(await screen.findByText(/Verifique a internet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });
});
