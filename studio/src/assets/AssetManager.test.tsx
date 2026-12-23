import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDocumentSession, openDocumentSession, useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { AssetManager } from './AssetManager';
import { assetsOf } from './model';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

const ROOT = '/jogos/verao';
const PACK = '/downloads/Noraneko';

async function setup(opts: { gallery?: boolean } = {}) {
  const fs = new MemoryFs();
  await createProject(fs, { root: ROOT, title: 'Verão', defaultLocale: 'pt-BR' });
  await fs.writeText(`${PACK}/Train_beach.png`, 'png1');
  await fs.writeText(`${PACK}/Sitting_Room.png`, 'png2');
  await fs.writeText(`${PACK}/Thumbs.db`, 'lixo');
  await fs.writeText(`${PACK}/animado.gif`, 'gif');
  await fs.writeText(`${PACK}/ReadMe.txt`, 'Free for any use, credit Noraneko Games.');
  await fs.writeText('/downloads/safe.png', 'safe');
  const opened = await openProject(fs, ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  if (opts.gallery) store.applyEdit([{ op: 'add', path: '/project/gallery', value: { sections: ['images'] } }], { label: 'galeria' });
  render(<AssetManager fs={fs} pickFolder={async () => PACK} pickFiles={async () => ['/downloads/safe.png']} />);
  return { fs, store };
}

describe('AssetManager (M6-09)', () => {
  beforeEach(() => {
    useProjectSession.setState({ current: null });
    useReveal.setState({ target: null, seq: 0 });
  });
  afterEach(async () => {
    cleanup();
    await closeDocumentSession();
  });

  it('aceite: importa a pasta do Noraneko com crédito e licença em um passo', async () => {
    const { fs, store } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Importar pasta…' }));
    await screen.findByRole('group', { name: 'Importação em andamento' });
    // GIF recusado com mensagem; lixo do sistema e licença não viram assets
    expect(screen.getByRole('alert')).toHaveTextContent('GIF não é aceito');
    expect(screen.queryByText('Thumbs.db')).toBeNull();
    // ambíguo: imagem solta numa pasta sem dica de tipo
    expect(screen.getAllByText('confirme o tipo')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Tipo de Train_beach.png'), { target: { value: 'background' } });
    fireEvent.change(screen.getByLabelText('Tipo de Sitting_Room.png'), { target: { value: 'background' } });
    expect(screen.getByText('bg/train_beach')).toBeInTheDocument();

    const importButton = screen.getByRole('button', { name: 'Importar 2 arquivos' });
    fireEvent.click(screen.getByLabelText('De outra pessoa ou pacote'));
    expect(screen.getByRole('button', { name: 'Importar 2 arquivos' })).toBeDisabled(); // sem autor
    fireEvent.change(screen.getByLabelText('Autor'), { target: { value: 'Noraneko Games' } });
    fireEvent.change(screen.getByLabelText('Licença'), { target: { value: 'Pack terms, see ReadMe.txt' } });
    // o ReadMe da pasta já vem escolhido como arquivo da licença
    expect(screen.getByLabelText('Arquivo da licença')).toHaveValue(`${PACK}/ReadMe.txt`);
    expect(importButton).toBeEnabled();
    fireEvent.click(importButton);

    await screen.findByText('2 assets importados com crédito.');
    const assets = assetsOf(store.getState().doc);
    expect(assets['bg/train_beach']).toEqual({
      path: 'backgrounds/noraneko/Train_beach.png',
      type: 'background',
      credit: { author: 'Noraneko Games', license: 'Pack terms, see ReadMe.txt', license_file: 'licenses/noraneko/ReadMe.txt' },
    });
    expect(assets['bg/sitting_room']?.credit?.author).toBe('Noraneko Games');
    expect(await fs.readText(`${ROOT}/assets/backgrounds/noraneko/Train_beach.png`)).toBe('png1');
    expect(await fs.readText(`${ROOT}/assets/licenses/noraneko/ReadMe.txt`)).toContain('Noraneko');
    await store.flush();
    const disk = JSON.parse(await fs.readText(`${ROOT}/assets.json`));
    expect(disk.assets['bg/train_beach'].credit.license_file).toBe('licenses/noraneko/ReadMe.txt');
    // um passo de undo
    store.undo();
    expect(Object.keys(assetsOf(store.getState().doc))).toHaveLength(0);
  });

  it('"Fiz eu" importa sem crédito; selo e filtro "De terceiros" listam os de terceiros', async () => {
    const { store } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Importar pasta…' }));
    await screen.findByRole('group', { name: 'Importação em andamento' });
    fireEvent.click(screen.getByRole('button', { name: 'Importar 2 arquivos' }));
    await screen.findByText('2 assets importados.');
    expect(assetsOf(store.getState().doc)['img/train_beach']?.credit).toBeUndefined();

    // dá crédito a um deles pelo detalhe
    fireEvent.click(screen.getByRole('button', { name: /img\/train_beach/ }));
    const detail = screen.getByRole('article', { name: 'Asset img/train_beach' });
    fireEvent.click(within(detail).getByLabelText('De outra pessoa ou pacote'));
    fireEvent.change(within(detail).getByLabelText('Link'), { target: { value: 'nao e link' } });
    fireEvent.change(within(detail).getByLabelText('Autor'), { target: { value: 'Alguém' } });
    expect(within(detail).getByRole('alert')).toHaveTextContent('endereço completo');
    fireEvent.change(within(detail).getByLabelText('Link'), { target: { value: 'https://exemplo.com/pack' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Salvar crédito' }));
    expect(assetsOf(store.getState().doc)['img/train_beach']?.credit).toEqual({ author: 'Alguém', url: 'https://exemplo.com/pack' });

    fireEvent.click(screen.getByRole('button', { name: 'De terceiros (1)' }));
    const list = screen.getByRole('list', { name: 'Assets' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByText('De terceiros')).toBeInTheDocument();
  });

  it('galeria: a caixa só aparece com a seção ligada; ordem muda e é renumerada', async () => {
    const { store } = await setup({ gallery: true });
    fireEvent.click(screen.getByRole('button', { name: 'Importar pasta…' }));
    await screen.findByRole('group', { name: 'Importação em andamento' });
    fireEvent.change(screen.getByLabelText('Tipo de Train_beach.png'), { target: { value: 'background' } });
    fireEvent.change(screen.getByLabelText('Tipo de Sitting_Room.png'), { target: { value: 'background' } });
    fireEvent.click(screen.getByRole('button', { name: 'Importar 2 arquivos' }));
    await screen.findByText('2 assets importados.');
    for (const id of ['bg/sitting_room', 'bg/train_beach']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(id) }));
      fireEvent.click(screen.getByLabelText('Mostrar na galeria'));
    }
    expect(assetsOf(store.getState().doc)['bg/train_beach']?.gallery).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Subir' }));
    const a = assetsOf(store.getState().doc);
    expect(a['bg/train_beach']?.gallery_order).toBe(0);
    expect(a['bg/sitting_room']?.gallery_order).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Na galeria (2)' }));
    // desmarcar tira a ordem
    fireEvent.click(screen.getByLabelText('Mostrar na galeria'));
    expect(assetsOf(store.getState().doc)['bg/train_beach']).not.toHaveProperty('gallery_order');
  });

  it('sem a seção, explica onde ligar a galeria', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Importar pasta…' }));
    await screen.findByRole('group', { name: 'Importação em andamento' });
    fireEvent.change(screen.getByLabelText('Tipo de Train_beach.png'), { target: { value: 'background' } });
    fireEvent.click(screen.getByLabelText('Importar Sitting_Room.png'));
    fireEvent.click(screen.getByRole('button', { name: 'Importar 1 arquivo' }));
    await screen.findByText('1 asset importado.');
    expect(screen.queryByLabelText('Mostrar na galeria')).toBeNull();
    expect(screen.getByText(/não tem a seção “Imagens”/)).toBeInTheDocument();
  });

  it('palco do sprite e versão censurada (esconder e substituta importada)', async () => {
    const { store } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Importar pasta…' }));
    await screen.findByRole('group', { name: 'Importação em andamento' });
    fireEvent.change(screen.getByLabelText('Tipo de Train_beach.png'), { target: { value: 'sprite' } });
    fireEvent.change(screen.getByLabelText('Tipo de Sitting_Room.png'), { target: { value: 'background' } });
    fireEvent.click(screen.getByRole('button', { name: 'Importar 2 arquivos' }));
    await screen.findByText('2 assets importados.');

    fireEvent.click(screen.getByRole('button', { name: /char\/train_beach/ }));
    fireEvent.change(screen.getByLabelText('Âncora vertical'), { target: { value: '0.9' } });
    fireEvent.change(screen.getByLabelText('Escala'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar palco' }));
    expect(assetsOf(store.getState().doc)['char/train_beach']).toMatchObject({ anchor: [0.5, 0.9], scale: 1.5 });
    fireEvent.change(screen.getByLabelText('Escala'), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Aplicar palco' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /bg\/sitting_room/ }));
    fireEvent.click(screen.getByLabelText('Esconder no modo stream'));
    expect(assetsOf(store.getState().doc)['bg/sitting_room']?.censored).toEqual({ hide: true });
    fireEvent.click(screen.getByRole('button', { name: 'Importar substituta…' }));
    await waitFor(() => expect(assetsOf(store.getState().doc)['bg/sitting_room']?.censored).toEqual({ replace_with: 'bg/sitting_room_safe' }));
    expect(assetsOf(store.getState().doc)['bg/sitting_room_safe']?.type).toBe('background');
    fireEvent.click(screen.getByRole('button', { name: 'Modo stream (1)' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('"Ir até lá" abre o asset do erro', async () => {
    const { store } = await setup();
    store.applyEdit([{ op: 'add', path: '/assets/ui~1icon', value: { path: 'ui/icon.png', type: 'image' } }], { label: 'x' });
    useReveal.getState().reveal({ kind: 'asset', assetId: 'ui/icon' });
    await screen.findByRole('article', { name: 'Asset ui/icon' });
    expect(useDocumentSession.getState().store).toBe(store);
  });

  describe('gestão do asset (F4.1)', () => {
    async function withAssets() {
      const ctx = await setup();
      ctx.store.applyEdit(
        [
          { op: 'add', path: '/assets/sfx~1waves', value: { path: 'audio/sfx/waves.ogg', type: 'audio_sfx' } },
          { op: 'add', path: '/assets/bg~1praia', value: { path: 'backgrounds/praia.png', type: 'background' } },
          { op: 'add', path: '/scenes/s1', value: { id: 's1', chapter: 'c1', title: 'A', nodes: [{ id: 'n1', type: 'background', asset: 'bg/praia' }, { id: 'n2', type: 'end' }] } },
        ],
        { label: 'x' },
      );
      return ctx;
    }

    it('mostra onde o asset é usado e renomeia o ID em todo o projeto, seguindo a seleção', async () => {
      const { store } = await withAssets();
      fireEvent.click(screen.getByRole('button', { name: /bg\/praia/ }));
      const usages = screen.getByRole('region', { name: 'Onde é usado' });
      expect(within(usages).getByText(/Cena “A”|Scene “A”/)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Novo ID'), { target: { value: 'Praia Bonita' } });
      expect(screen.getByRole('button', { name: 'Renomear ID' })).toBeDisabled();
      expect(screen.getByRole('alert')).toHaveTextContent('letra minúscula');
      fireEvent.change(screen.getByLabelText('Novo ID'), { target: { value: 'bg/praia_bonita' } });
      fireEvent.click(screen.getByRole('button', { name: 'Renomear ID' }));
      await screen.findByRole('article', { name: 'Asset bg/praia_bonita' });
      const d = store.getState().doc;
      expect(assetsOf(d)['bg/praia']).toBeUndefined();
      expect((d.scenes.s1 as { nodes: { asset?: string }[] }).nodes[0]?.asset).toBe('bg/praia_bonita');
    });

    it('troca o tipo (música guardada como efeito) com o prefixo do ID', async () => {
      const { store } = await withAssets();
      fireEvent.click(screen.getByRole('button', { name: /sfx\/waves/ }));
      fireEvent.change(within(screen.getByRole('article', { name: 'Asset sfx/waves' })).getByLabelText('Tipo'), { target: { value: 'audio_music' } });
      fireEvent.click(screen.getByRole('button', { name: 'Trocar tipo' }));
      await screen.findByRole('article', { name: 'Asset music/waves' });
      expect(assetsOf(store.getState().doc)['music/waves']?.type).toBe('audio_music');
    });

    it('apagar pede confirmação, avisa dos usos e o desfazer devolve', async () => {
      const { store } = await withAssets();
      fireEvent.click(screen.getByRole('button', { name: /bg\/praia/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Apagar asset…' }));
      expect(screen.getByRole('alert')).toHaveTextContent('é usado 1 vez');
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(assetsOf(store.getState().doc)['bg/praia']).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: 'Apagar asset…' }));
      fireEvent.click(screen.getByRole('button', { name: 'Apagar mesmo assim' }));
      expect(assetsOf(store.getState().doc)['bg/praia']).toBeUndefined();
      expect(screen.queryByRole('article', { name: 'Asset bg/praia' })).toBeNull();
      store.undo();
      expect(assetsOf(store.getState().doc)['bg/praia']).toBeDefined();
    });

    it('substitui o arquivo mantendo o ID', async () => {
      const { fs, store } = await withAssets();
      await fs.writeText(`${ROOT}/assets/backgrounds/praia.png`, 'velho');
      fireEvent.click(screen.getByRole('button', { name: /bg\/praia/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Substituir arquivo…' }));
      await screen.findByText('Arquivo de bg/praia substituído.');
      expect(await fs.readText(`${ROOT}/assets/backgrounds/praia.png`)).toBe('safe');
      expect(assetsOf(store.getState().doc)['bg/praia']?.path).toBe('backgrounds/praia.png');
    });
  });
});
