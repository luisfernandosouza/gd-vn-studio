import { useDockRequest } from '../navigation/dock';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createProject } from './create';
import { MemoryFs } from './memory-fs';
import { useProjectSession } from './session';
import { useI18n } from '../i18n';

describe('Project Manager na janela', () => {
  afterEach(cleanup);
  beforeEach(() => {
    useProjectSession.setState({ current: null });
    try {
      localStorage.clear();
    } catch {
      // sem armazenamento
    }
  });

  it('cria um projeto pela tela e o abre', async () => {
    const fs = new MemoryFs();
    render(<App io={{ fs, pickFolder: async () => '/jogos' }} />);
    fireEvent.change(screen.getByLabelText('Game name'), { target: { value: 'Verão na Praia' } });
    fireEvent.change(screen.getByLabelText('Language you write in'), { target: { value: 'pt-BR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }));
    expect(await screen.findByText('/jogos/verao_na_praia')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByRole('heading', { name: 'Verão na Praia' })).toBeInTheDocument();
    expect(screen.getByText('Chapters: 1')).toBeInTheDocument();
    expect(await fs.exists('/jogos/verao_na_praia/project.json')).toBe(true);

    // fechar volta ao Project Manager, com o projeto nos recentes
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close project' }));
    expect(await screen.findByRole('button', { name: /Verão na Praia/ })).toBeInTheDocument();
  });

  it('o idioma do jogo novo vem da interface do Studio, não do idioma do sistema (#287)', () => {
    const system = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    useI18n.getState().setLocale('pt-BR');
    try {
      render(<App io={{ fs: new MemoryFs(), pickFolder: async () => null }} />);
      const select = () =>
        screen.getByText(/^(Idioma em que você escreve|Sprache, in der du schreibst|Langue dans laquelle vous écrivez|執筆する言語)$/).closest('label')!.querySelector('select') as HTMLSelectElement;
      expect(select().value).toBe('pt-BR');
      // sem escolha do autor, acompanha a troca de idioma da interface
      act(() => useI18n.getState().setLocale('de'));
      expect(select().value).toBe('de');
      // com escolha do autor, ela vale
      fireEvent.change(select(), { target: { value: 'ja' } });
      act(() => useI18n.getState().setLocale('fr'));
      expect(select().value).toBe('ja');
    } finally {
      system.mockRestore();
      useI18n.getState().setLocale('en');
    }
  });

  it('abre um projeto existente pelo seletor de pasta', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/outro', title: 'Outro Jogo', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/outro' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    expect(await screen.findByRole('heading', { name: 'Outro Jogo' })).toBeInTheDocument();
  });

  it('chega ao Editor de telas, ao Modo stream e à Exportação pela tela do projeto (app empacotado)', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/nav', title: 'Nav', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/nav' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    await screen.findByRole('heading', { name: 'Nav' });
    // qualquer editor abre em um clique na aba, sem passar pelo resumo (F2.3, #290)
    for (const name of ['Screen editor', 'Stream mode', 'Export the game', 'Scene editor', 'Home']) {
      fireEvent.click(await screen.findByRole('tab', { name }));
      expect(await screen.findByRole('tab', { name, selected: true })).toBeInTheDocument();
      expect(document.getElementById('editor-panel')).toBeInTheDocument();
    }
    // o idioma da interface não fica mais no topo de toda tela: só nas Preferências
    expect(screen.queryByLabelText('Interface language')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Preferences' }));
    expect(await screen.findByLabelText('Interface language')).toBeInTheDocument();
  });

  it('as abas dos editores se movem por teclado (setas, Home e End) (F2.3, #290)', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/abas', title: 'Abas', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/abas' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    await screen.findByRole('tab', { name: 'Scene editor' });
    const tabs = screen.getAllByRole('tab');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(await screen.findByRole('tab', { name: 'Scene editor', selected: true })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Scene editor' }), { key: 'End' });
    expect(tabs.at(-1)).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tabs.at(-1)!, { key: 'ArrowRight' });
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('Problemas e Preview ficam numa doca de qualquer editor, e o Preview não desmonta ao trocar de editor (F2.5, #292)', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/doca', title: 'Doca', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/doca' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Scene editor' }));
    const preview = screen.getByRole('button', { name: 'Preview', pressed: false });
    fireEvent.click(preview);
    const panel = screen.getByRole('region', { name: 'Preview' });
    expect(panel).toBeVisible();
    for (const name of ['Characters', 'Screen editor', 'Home']) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(screen.getByRole('region', { name: 'Preview' })).toBe(panel);
      expect(panel).toBeVisible();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Problems' }));
    expect(await screen.findByRole('region', { name: 'Problems' })).toBeVisible();
    expect(panel).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Problems', pressed: true }));
    expect(screen.queryByRole('region', { name: 'Problems' })).toBeNull();
  });

  it('"Abrir Preview" da aba Disponibilidade abre a doca do Preview (F3.2, #294)', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/abrir', title: 'Abrir', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/abrir' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Scene editor' }));
    expect(screen.getByRole('button', { name: 'Preview', pressed: false })).toBeInTheDocument();
    useDockRequest.getState().open('preview');
    expect(await screen.findByRole('button', { name: 'Preview', pressed: true })).toBeInTheDocument();
  });

  it('mostra a mensagem quando a pasta não é um projeto', async () => {
    const fs = new MemoryFs();
    await fs.createDir('/vazia');
    render(<App io={{ fs, pickFolder: async () => '/vazia' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('has no project.json');
  });

  it('recusa formato de um Studio mais novo', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/novo', title: 'Novo', defaultLocale: 'en' });
    const project = JSON.parse(await fs.readText('/jogos/novo/project.json'));
    await fs.writeText('/jogos/novo/project.json', JSON.stringify({ ...project, format_version: '2.0.0' }));
    render(<App io={{ fs, pickFolder: async () => '/jogos/novo' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('newer version of the Studio'));
  });
});

describe('rodapé de status (F5.7, #321)', () => {
  it('mostra a seleção do editor de cenas e o estado da gravação na barra de baixo', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/jogos/rodape', title: 'Rodape', defaultLocale: 'en' });
    render(<App io={{ fs, pickFolder: async () => '/jogos/rodape' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Scene editor' }));
    const bar = screen.getByRole('toolbar', { name: 'Panels' });
    await waitFor(() => expect(bar.querySelector('.dock-selection')?.textContent).toMatch(/^Scene “.+”/));
    expect(bar.querySelector('.save-indicator')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Home' }));
    await waitFor(() => expect(bar.querySelector('.dock-selection')).toBeNull());
  });
});
