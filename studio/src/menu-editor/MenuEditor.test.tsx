import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { handleHistoryKey } from '../document/history-keys';
import { useReveal } from '../navigation/reveal';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { MenuEditor } from './MenuEditor';
import { findElement, type Json } from './model';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

async function setup(initialScreenId = 'title', fs = demoMemoryFs()) {
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  render(<MenuEditor store={store} initialScreenId={initialScreenId} />);
  return store;
}
const openLibrary = (): void => void fireEvent.click(screen.getByRole('tab', { name: 'Adicionar' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Nova tela' }));
    expect(screen.getByRole('button', { name: 'Criar tela' })).toBeDisabled();
    // o botão libera enquanto o nome é digitado, sem precisar sair do campo
    const form = within(screen.getByRole('form', { name: 'Nova tela' }));
    fireEvent.change(form.getByLabelText('Nome da tela'), { target: { value: 'Menu novo' } });
    expect(screen.getByRole('button', { name: 'Criar tela' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Modelo'), { target: { value: 'bottom_bar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar tela' }));
    // o nome técnico sai do nome escrito
    expect(store.getState().doc.ui.menu_novo).toMatchObject({ id: 'menu_novo', editor: { name: 'Menu novo' } });
    expect(findElement(store.getState().doc.ui.menu_novo!, 'btn_quit')).not.toBeNull();
    openLibrary();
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
    store.undo();
    expect(element(store, 'title', 'btn_new_game').text).toBe('Novo jogo');
    // dentro de um grupo quem define a posição é ele, como no jogo
    expect(screen.queryByLabelText('Posição X')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar Menu' }));
    expect(screen.getByLabelText('Posição X')).toBeInTheDocument();
  });

  it('move o elemento com as setas do teclado, juntando as teclas num passo de undo', async () => {
    const store = await setup();
    const logo = screen.getByLabelText('image logo');
    fireEvent.pointerDown(logo);
    const before = element(store, 'title', 'logo').position as number[];
    for (const shiftKey of [false, false, true]) fireEvent.keyDown(logo, { key: 'ArrowRight', shiftKey });
    const after = element(store, 'title', 'logo').position as number[];
    // um pixel por tecla, dez com Shift
    expect((after[0]! - before[0]!) * 1920).toBeCloseTo(12, 1);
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
    openLibrary();
    fireEvent.click(screen.getByRole('button', { name: 'Texto' }));
    // texto novo cabe; um botão sem texto e sem dica gera aviso de nome
    fireEvent.click(screen.getByRole('button', { name: 'Botão' }));
    const btn = findElement(store.getState().doc.ui.title!, 'btn')!;
    const text = within(screen.getByRole('complementary', { name: 'Propriedades' })).getByLabelText('Texto');
    fireEvent.change(text, { target: { value: '' } });
    fireEvent.blur(text);
    expect(btn).toBeTruthy();
    const panel = screen.getByRole('region', { name: 'Checagens da tela' });
    expect(within(panel).getByText(/btn não tem texto nem dica/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Ir até Botão' }));
    expect(screen.getByRole('group', { name: 'Elemento Botão' })).toBeInTheDocument();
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
    expect(screen.getByRole('status')).toHaveTextContent('Prévia ao vivo (Configurações)');
    fireEvent.keyDown(within(screen.getByTestId('canvas')).getAllByRole('button')[0]!, { key: 'Escape' });
    expect(screen.getByRole('status')).toHaveTextContent('Prévia ao vivo (Menu inicial)');
  });

  it('posição em pixels do canto do item, como no jogo', async () => {
    const store = await setup();
    fireEvent.pointerDown(screen.getByLabelText('image logo'));
    const x = screen.getByLabelText('Posição X');
    fireEvent.change(x, { target: { value: '300' } });
    fireEvent.blur(x);
    expect(screen.getByLabelText('Posição X')).toHaveValue(300);
    expect(Number.parseFloat(screen.getByLabelText('image logo').style.left)).toBeCloseTo(300, 0);
    act(() => store.undo());
    expect(screen.getByLabelText('Posição X')).not.toHaveValue(300);
  });

  it('mover e desfazer deixa o arquivo idêntico', async () => {
    const fs = demoMemoryFs();
    const store = await setup('title', fs);
    const path = `${PROJECT_ROOT}/ui/title.json`;
    // a primeira gravação pode normalizar o arquivo; a comparação é entre duas gravações do Studio
    const logo = screen.getByLabelText('image logo');
    fireEvent.keyDown(logo, { key: 'ArrowRight' });
    store.undo();
    await store.flush();
    const before = await fs.readText(path);
    fireEvent.pointerDown(logo, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(logo, { clientX: 160, clientY: 130 });
    fireEvent.pointerUp(logo, { clientX: 160, clientY: 130 });
    await store.flush();
    expect(await fs.readText(path)).not.toBe(before);
    store.undo();
    await store.flush();
    expect(await fs.readText(path)).toBe(before);
  });

  it('um clique que treme não move o item', async () => {
    const store = await setup();
    const before = element(store, 'title', 'logo').position;
    const logo = screen.getByLabelText('image logo');
    fireEvent.pointerDown(logo, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(logo, { clientX: 101, clientY: 101 });
    fireEvent.pointerUp(logo, { clientX: 101, clientY: 101 });
    expect(element(store, 'title', 'logo').position).toEqual(before);
  });

  it('Ctrl+Z com um item em foco chega ao desfazer do app', async () => {
    const store = await setup();
    const logo = screen.getByLabelText('image logo');
    const before = element(store, 'title', 'logo').position;
    fireEvent.keyDown(logo, { key: 'ArrowRight' });
    const onKey = (e: KeyboardEvent): void => void handleHistoryKey(e, store);
    window.addEventListener('keydown', onKey);
    fireEvent.keyDown(logo, { key: 'z', ctrlKey: true });
    window.removeEventListener('keydown', onKey);
    expect(element(store, 'title', 'logo').position).toEqual(before);
  });

  it('sem Preview, Testar no jogo avisa na barra', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Testar no jogo' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('prévia no idioma do projeto mostra o texto traduzido', async () => {
    await setup();
    fireEvent.change(screen.getByLabelText('Idioma da prévia'), { target: { value: 'en' } });
    expect(within(screen.getByTestId('canvas')).getByLabelText('button btn_new_game')).toHaveTextContent('New game');
    fireEvent.click(screen.getByLabelText('Prévia ao vivo'));
    expect(within(screen.getByTestId('canvas')).getByLabelText('button btn_new_game')).toHaveTextContent('New game');
  });

  describe('organizar (etapa 3)', () => {
    type Store = Awaited<ReturnType<typeof setup>>;
    const layers = (): string[] => screen.getAllByRole('treeitem').map((r) => r.getAttribute('aria-label')!);
    const row = (name: string): HTMLElement => screen.getByRole('treeitem', { name });
    const pick = (name: string, init: object = {}): void => {
      fireEvent.pointerDown(row(name), { button: 0, ...init });
      fireEvent.pointerUp(row(name), init);
    };
    const openGameScreen = (name: string): void => void fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
    const editorOf = (store: Store, id: string): unknown => element(store, 'title', id).editor;

    it('personaliza a tela de pausa sem digitar um nome técnico, e volta ao padrão', async () => {
      const store = await setup();
      openGameScreen('Pausa');
      // enquanto é a do jogo, a tela só aparece: nada entra no projeto
      expect(within(screen.getByTestId('canvas')).getByLabelText('button btn_resume')).toHaveTextContent('Voltar ao jogo');
      expect(store.getState().doc.ui.pause).toBeUndefined();
      expect(screen.queryByRole('region', { name: 'Checagens da tela' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Personalizar' }));
      expect(store.getState().doc.ui.pause).toMatchObject({ id: 'pause', kind: 'pause' });
      const item = within(screen.getByTestId('canvas')).getByLabelText('button btn_resume');
      fireEvent.pointerDown(item, { button: 0 });
      fireEvent.pointerUp(item);
      const text = screen.getByLabelText('Texto');
      fireEvent.change(text, { target: { value: 'Continuar lendo' } });
      fireEvent.blur(text);
      expect(element(store, 'pause', 'btn_resume').text).toBe('Continuar lendo');
      fireEvent.keyDown(item, { key: 'Escape' });
      fireEvent.keyDown(item, { key: 'Escape' });
      fireEvent.click(screen.getByRole('button', { name: 'Voltar à tela padrão do jogo' }));
      expect(store.getState().doc.ui.pause).toBeUndefined();
      expect(screen.getByRole('button', { name: 'Personalizar' })).toBeInTheDocument();
    });

    it('as camadas mostram a frente no topo e escolhem o item na tela', async () => {
      await setup();
      expect(layers().slice(0, 4)).toEqual(['Concha', 'Créditos', 'Menu', 'Continuar']);
      pick('Carregar');
      expect(row('Carregar')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('group', { name: 'Elemento Carregar' })).toBeInTheDocument();
      fireEvent.keyDown(row('Menu'), { key: 'ArrowLeft' });
      expect(layers()).not.toContain('Carregar');
    });

    it('renomeia, bloqueia e oculta sem mudar o que o jogo mostra', async () => {
      const store = await setup();
      const before = structuredClone(element(store, 'title', 'logo'));
      fireEvent.keyDown(row('logo'), { key: 'F2' });
      const field = screen.getByRole('textbox', { name: 'Nome' });
      fireEvent.change(field, { target: { value: 'Marca' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      fireEvent.click(screen.getByRole('button', { name: 'Bloquear Marca' }));
      fireEvent.click(screen.getByRole('button', { name: 'Ocultar Marca no editor' }));
      expect(editorOf(store, 'logo')).toEqual({ name: 'Marca', locked: true, hidden: true });
      expect({ ...element(store, 'title', 'logo'), editor: undefined }).toEqual({ ...before, editor: undefined });
      // com o cadeado, Delete não apaga
      pick('Marca');
      fireEvent.keyDown(row('Marca'), { key: 'Delete' });
      expect(element(store, 'title', 'logo')).toBeTruthy();
      for (let i = 0; i < 3; i++) act(() => store.undo());
      expect(element(store, 'title', 'logo')).toEqual(before);
    });

    it('agrupa com Ctrl+G, escolhe o grupo por um item dele e desagrupa', async () => {
      const store = await setup();
      pick('logo');
      pick('Créditos', { ctrlKey: true });
      fireEvent.keyDown(row('Créditos'), { key: 'g', ctrlKey: true });
      expect(editorOf(store, 'logo')).toEqual({ group: 'Grupo' });
      expect(editorOf(store, 'btn_credits')).toEqual({ group: 'Grupo' });
      const logo = screen.getByLabelText('image logo');
      fireEvent.keyDown(logo, { key: 'Escape' });
      fireEvent.pointerDown(logo, { button: 0 });
      fireEvent.pointerUp(logo);
      expect(screen.getByRole('group', { name: '2 itens escolhidos' })).toBeInTheDocument();
      fireEvent.keyDown(logo, { key: 'G', ctrlKey: true, shiftKey: true });
      expect(editorOf(store, 'logo')).toBeUndefined();
      expect(editorOf(store, 'btn_credits')).toBeUndefined();
    });

    it('a biblioteca acha pelo nome e põe a imagem na tela', async () => {
      const store = await setup();
      openLibrary();
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SHELL' } });
      fireEvent.click(screen.getByRole('button', { name: 'shell' }));
      expect(element(store, 'title', 'shell_2')).toMatchObject({ type: 'image', asset: 'obj/shell' });
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nada disso' } });
      expect(screen.getByText('Nada com esse nome.')).toBeInTheDocument();
    });

    it('edita o cenário na mesma área, com camadas, estado e ação cosmética, e volta para a tela', async () => {
      const store = await setup();
      const set = (): Json => store.getState().doc.sets.beach_title!;
      const before = structuredClone(set());
      fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
      expect(layers()).toEqual(['Lâmpada', 'shell', 'lamp off', 'sea', 'sky day']);
      const shell = within(screen.getByTestId('canvas')).getByLabelText('layer shell');
      fireEvent.pointerDown(shell, { button: 0 });
      fireEvent.pointerUp(shell);
      fireEvent.keyDown(shell, { key: 'ArrowRight', shiftKey: true });
      const at = (l: Json): number => (l.position as number[])[0]!;
      const moved = (set().layers as Json[])[3]!;
      expect((at(moved) - 0.575) * 1920).toBeCloseTo(10, 1);
      // só a posição muda no arquivo: nada da tela virtual vaza
      expect({ ...set(), layers: (set().layers as Json[]).map((l) => (l.id === 'shell' ? { ...l, position: [0.575, 0.845] } : l)) }).toEqual(before);
      expect(Object.keys(store.getState().doc.ui)).not.toContain('$set');
      act(() => store.undo());
      expect(set()).toEqual(before);

      openLibrary();
      fireEvent.click(screen.getByRole('button', { name: 'shell' }));
      expect((set().layers as Json[]).map((l) => l.id)).toEqual(['sky', 'sea', 'lamp', 'shell', 'shell_2']);
      act(() => store.undo());

      pick('Lâmpada');
      const spot = screen.getByRole('group', { name: 'Hotspot Lâmpada' });
      // só as ações cosméticas aparecem no hotspot do cenário
      const options = within(within(spot).getAllByLabelText('Nova ação')[0]!).getAllByRole('option').map((o) => o.getAttribute('value'));
      expect(options).toContain('toggle_state');
      expect(options).not.toContain('new_game');
      fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
      expect(screen.getByRole('group', { name: 'Tela Menu inicial' })).toBeInTheDocument();
      await act(async () => undefined);
    });
  });

  describe('edição direta na tela', () => {
    const top = (store: Awaited<ReturnType<typeof setup>>): string[] => (store.getState().doc.ui.title!.elements as Json[]).map((e) => String(e.id));
    const menu = (store: Awaited<ReturnType<typeof setup>>): string[] => (element(store, 'title', 'menu').children as Json[]).map((e) => String(e.id));
    const focusAndKey = (el: HTMLElement, init: { key: string; ctrlKey?: boolean; shiftKey?: boolean }): void => {
      el.focus();
      fireEvent.keyDown(el, init);
    };
    const click = (el: HTMLElement, init: object = {}): void => {
      fireEvent.pointerDown(el, { button: 0, ...init });
      fireEvent.pointerUp(el, init);
    };

    it('seleciona vários com Shift, move todos com as setas e exclui, um passo de undo por vez', async () => {
      const store = await setup();
      click(screen.getByLabelText('image logo'));
      click(screen.getByLabelText('button btn_credits'), { shiftKey: true });
      expect(screen.getByRole('group', { name: '2 itens escolhidos' })).toBeInTheDocument();
      const before = ['logo', 'btn_credits'].map((id) => (element(store, 'title', id).position as number[])[0]!);
      focusAndKey(screen.getByLabelText('image logo'), { key: 'ArrowLeft', shiftKey: true });
      const after = ['logo', 'btn_credits'].map((id) => (element(store, 'title', id).position as number[])[0]!);
      after.forEach((v, i) => expect((before[i]! - v) * 1920).toBeCloseTo(10, 1));
      focusAndKey(screen.getByLabelText('image logo'), { key: 'Delete' });
      expect(top(store)).not.toContain('logo');
      expect(top(store)).not.toContain('btn_credits');
      act(() => store.undo());
      expect(top(store)).toEqual(expect.arrayContaining(['logo', 'btn_credits']));
    });

    it('copia, cola e duplica pelo teclado, também em outra tela', async () => {
      const store = await setup();
      const logo = screen.getByLabelText('image logo');
      click(logo);
      focusAndKey(logo, { key: 'c', ctrlKey: true });
      focusAndKey(logo, { key: 'v', ctrlKey: true });
      expect(top(store).filter((id) => id.startsWith('logo'))).toHaveLength(2);
      focusAndKey(screen.getByLabelText('image logo'), { key: 'd', ctrlKey: true });
      expect(top(store).filter((id) => id.startsWith('logo'))).toHaveLength(3);
      const settings = screen.getByRole('button', { name: 'Configurações' });
      fireEvent.click(settings);
      focusAndKey(settings, { key: 'v', ctrlKey: true });
      expect((store.getState().doc.ui.settings!.elements as Json[]).map((e) => e.id)).toContain('logo');
      // onde se digita, os atalhos são do texto
      const count = (store.getState().doc.ui.settings!.elements as Json[]).length;
      focusAndKey(screen.getByLabelText('Posição X'), { key: 'v', ctrlKey: true });
      expect(store.getState().doc.ui.settings!.elements).toHaveLength(count);
    });

    it('reordena a lista com as setas e tira o item do grupo pelo menu', async () => {
      const store = await setup();
      const order = menu(store);
      const item = screen.getByLabelText('button btn_new_game');
      click(item);
      focusAndKey(item, { key: 'ArrowDown' });
      const at = order.indexOf('btn_new_game');
      expect(menu(store).indexOf('btn_new_game')).toBe(at + 1);
      // o foco continua no item, para seguir com o teclado
      expect(document.activeElement).toBe(screen.getByLabelText('button btn_new_game'));
      fireEvent.contextMenu(screen.getByLabelText('button btn_new_game'));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Tirar da lista' }));
      expect(menu(store)).not.toContain('btn_new_game');
      expect(top(store)).toContain('btn_new_game');
      act(() => store.undo());
      act(() => store.undo());
      expect(menu(store)).toEqual(order);
    });

    it('Esc sobe para o grupo e depois limpa a seleção', async () => {
      await setup();
      const item = screen.getByLabelText('button btn_new_game');
      click(item);
      focusAndKey(item, { key: 'Escape' });
      expect(screen.getByRole('group', { name: 'Elemento Menu' })).toBeInTheDocument();
      focusAndKey(item, { key: 'Escape' });
      expect(screen.getByRole('group', { name: 'Tela Menu inicial' })).toBeInTheDocument();
    });

    it('escreve o texto na própria tela, no idioma do projeto', async () => {
      const store = await setup();
      fireEvent.change(screen.getByLabelText('Idioma da prévia'), { target: { value: 'en' } });
      fireEvent.doubleClick(screen.getByLabelText('button btn_new_game'));
      expect(screen.getByLabelText('Idioma da prévia')).toHaveValue('pt-BR');
      const field = screen.getByLabelText('Texto de btn_new_game');
      expect(field).toHaveValue('Novo jogo');
      fireEvent.change(field, { target: { value: 'Começar' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(element(store, 'title', 'btn_new_game').text).toBe('Começar');
      fireEvent.doubleClick(screen.getByLabelText('button btn_new_game'));
      const again = screen.getByLabelText('Texto de btn_new_game');
      fireEvent.change(again, { target: { value: 'outra coisa' } });
      fireEvent.keyDown(again, { key: 'Escape' });
      expect(element(store, 'title', 'btn_new_game').text).toBe('Começar');
    });

    it('a alça muda o tamanho num passo só, sem mexer no lado oposto', async () => {
      const store = await setup();
      const button = screen.getByLabelText('button btn_credits');
      click(button);
      const before = Number.parseFloat(button.style.left);
      const wide = Number.parseFloat(button.style.width);
      const handle = document.querySelector('[data-handle="e"]')!;
      // sem medida da janela o zoom é 0,5: 40 px na janela são 80 na tela
      fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(handle, { clientX: 40, clientY: 0, altKey: true });
      fireEvent.pointerUp(handle, { clientX: 40, clientY: 0, altKey: true });
      expect((element(store, 'title', 'btn_credits').size as number[])[0]).toBeCloseTo(wide + 80, -0.5);
      expect(Math.abs(Number.parseFloat(screen.getByLabelText('button btn_credits').style.left) - before)).toBeLessThan(1);
      act(() => store.undo());
      expect(Number.parseFloat(screen.getByLabelText('button btn_credits').style.width)).toBe(wide);
    });

    it('com um item de grupo escolhido, o novo entra logo depois dele', async () => {
      const store = await setup();
      click(screen.getByLabelText('button btn_new_game'));
      openLibrary();
      fireEvent.click(screen.getByRole('button', { name: 'Botão' }));
      const list = menu(store);
      expect(list[list.indexOf('btn_new_game') + 1]).toBe('btn');
    });
  });
});
