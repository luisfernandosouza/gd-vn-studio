import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { MenuEditor } from './MenuEditor';
import { findElement, type Json } from './model';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

async function setup(initialScreenId = 'title') {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  render(<MenuEditor store={store} initialScreenId={initialScreenId} />);
  return store;
}
const element = (store: Awaited<ReturnType<typeof setup>>, screenId: string, id: string): Json => findElement(store.getState().doc.ui[screenId]!, id)!.element;

describe('MenuEditor (M7-01)', () => {
  beforeEach(() => {
    useProjectSession.setState({ current: null });
    useReveal.setState({ target: null, seq: 0 });
  });
  afterEach(async () => {
    cleanup();
    await closeDocumentSession();
  });

  it('mostra a tela no canvas e troca a proporção de prévia', async () => {
    await setup();
    const canvas = screen.getByTestId('canvas');
    expect(canvas).toHaveAttribute('data-aspect', '16:9');
    expect(within(canvas).getByLabelText('button btn_new_game')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Proporção'), { target: { value: '21:9' } });
    expect(canvas).toHaveAttribute('data-aspect', '21:9');
    expect(Number.parseFloat(canvas.style.aspectRatio)).toBeCloseTo(21 / 9, 3);
    fireEvent.click(screen.getByLabelText('Área segura'));
    expect(screen.getByTestId('safe-area')).toBeInTheDocument();
  });

  it('cria uma tela a partir de um modelo e adiciona elementos da biblioteca', async () => {
    const store = await setup();
    fireEvent.change(screen.getByLabelText('Nome da tela'), { target: { value: 'menu_novo' } });
    fireEvent.blur(screen.getByLabelText('Nome da tela'));
    fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: 'bottom_bar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar tela' }));
    expect(store.getState().doc.ui.menu_novo).toBeTruthy();
    expect(findElement(store.getState().doc.ui.menu_novo!, 'btn_quit')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Texto' }));
    expect(findElement(store.getState().doc.ui.menu_novo!, 'txt')).not.toBeNull();
    // desfazer é um passo só
    store.undo();
    expect(findElement(store.getState().doc.ui.menu_novo!, 'txt')).toBeNull();
  });

  it('edita o texto e a posição do elemento selecionado', async () => {
    const store = await setup();
    fireEvent.pointerDown(screen.getByLabelText('button btn_new_game'));
    const text = screen.getByLabelText('Texto');
    fireEvent.change(text, { target: { value: 'Começar' } });
    fireEvent.blur(text);
    expect(element(store, 'title', 'btn_new_game').text).toBe('Começar');
    const x = screen.getByLabelText('Posição X');
    expect(x).toBeInTheDocument();
    store.undo();
    expect(element(store, 'title', 'btn_new_game').text).toBe('Novo jogo');
  });

  it('move o elemento com as setas do teclado, juntando as teclas num passo de undo', async () => {
    const store = await setup();
    const logo = screen.getByLabelText('image logo');
    fireEvent.pointerDown(logo);
    const before = element(store, 'title', 'logo').position as number[];
    fireEvent.keyDown(logo, { key: 'ArrowRight' });
    fireEvent.keyDown(logo, { key: 'ArrowRight' });
    const after = element(store, 'title', 'logo').position as number[];
    expect(after[0]).toBeCloseTo(before[0]! + 0.01, 3);
    store.undo();
    expect(element(store, 'title', 'logo').position).toEqual(before);
  });

  it('monta uma ação em frase e aplica um estilo com um clique', async () => {
    const store = await setup();
    fireEvent.pointerDown(screen.getByLabelText('button btn_quit'));
    const clickGroup = screen.getAllByRole('group', { name: 'Ao clicar' })[0]!;
    expect(within(clickGroup).getByText('Ao clicar: sair do jogo')).toBeInTheDocument();
    fireEvent.change(within(clickGroup).getByLabelText('Nova ação'), { target: { value: 'open_screen' } });
    fireEvent.click(within(clickGroup).getByRole('button', { name: /Adicionar ação/ }));
    const actions = element(store, 'title', 'btn_quit').actions as Json[];
    expect(actions.map((a) => a.do)).toEqual(['quit', 'open_screen']);
    expect(within(clickGroup).getByText(/Ao clicar: abrir a tela/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar icon_round' }));
    expect(element(store, 'title', 'btn_quit').style).toBe('icon_round');
  });

  it('lista as checagens e leva até o elemento', async () => {
    const store = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Texto' }));
    // texto novo cabe; um botão sem texto e sem dica gera aviso de nome
    fireEvent.click(screen.getByRole('button', { name: 'Botão' }));
    const btn = findElement(store.getState().doc.ui.title!, 'btn')!;
    fireEvent.click(screen.getByLabelText('Texto'));
    const text = screen.getByLabelText('Texto');
    fireEvent.change(text, { target: { value: '' } });
    fireEvent.blur(text);
    expect(btn).toBeTruthy();
    const panel = screen.getByRole('region', { name: 'Checagens da tela' });
    expect(within(panel).getByText(/btn não tem texto nem dica/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Ir até btn' }));
    expect(screen.getByRole('group', { name: 'Elemento btn' })).toBeInTheDocument();
  });

  it('prévia ao vivo: setas movem o foco, Enter abre a outra tela e Esc volta', async () => {
    await setup();
    fireEvent.click(screen.getByLabelText('Prévia ao vivo'));
    const canvas = screen.getByTestId('canvas');
    const newGame = within(canvas).getByLabelText('button btn_new_game');
    expect(newGame.className).toContain('me-focused');
    fireEvent.keyDown(newGame, { key: 'ArrowDown' });
    const load = within(canvas).getByLabelText('button btn_load');
    expect(load.className).toContain('me-focused');
    for (let i = 0; i < 3; i++) fireEvent.keyDown(load, { key: 'ArrowDown' });
    expect(within(canvas).getByLabelText('button btn_settings').className).toContain('me-focused');
    fireEvent.keyDown(load, { key: 'Enter' });
    expect(screen.getByRole('status')).toHaveTextContent('Prévia ao vivo (settings)');
    fireEvent.keyDown(within(screen.getByTestId('canvas')).getAllByRole('button')[0]!, { key: 'Escape' });
    expect(screen.getByRole('status')).toHaveTextContent('Prévia ao vivo (title)');
  });

  it('prévia no idioma do projeto mostra o texto traduzido', async () => {
    await setup();
    fireEvent.change(screen.getByLabelText('Idioma da prévia'), { target: { value: 'en' } });
    expect(within(screen.getByTestId('canvas')).getByLabelText('button btn_new_game')).toHaveTextContent('Novo jogo');
    fireEvent.click(screen.getByLabelText('Prévia ao vivo'));
    expect(within(screen.getByTestId('canvas')).getByLabelText('button btn_new_game')).toHaveTextContent('New game');
  });

  it('o editor de cenários cria camada, estado e ação cosmética de hotspot', async () => {
    const store = await setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Cenários' }));
    fireEvent.click(screen.getByRole('button', { name: 'beach_title' }));
    const novo = screen.getByLabelText('Nova camada');
    fireEvent.change(novo, { target: { value: 'gaivota' } });
    fireEvent.blur(novo);
    const asset = screen.getByLabelText('Imagem da nova camada');
    fireEvent.change(asset, { target: { value: 'obj/shell' } });
    fireEvent.blur(asset);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar camada' }));
    expect((store.getState().doc.sets.beach_title!.layers as Json[]).map((l) => l.id)).toContain('gaivota');
    const spot = screen.getByRole('group', { name: 'Hotspot lamp_click' });
    // só as ações cosméticas aparecem no hotspot do cenário
    const options = within(within(spot).getAllByLabelText('Nova ação')[0]!).getAllByRole('option').map((o) => o.getAttribute('value'));
    expect(options).toContain('toggle_state');
    expect(options).not.toContain('new_game');
    await act(async () => undefined);
  });
});
