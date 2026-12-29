/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { openProject } from '../project-manager/open';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { runCommand } from '../scene-editor/commands';
import { describeAction, defaultAction, specOf, ACTION_SPECS } from './actions';
import { checkScreen, nextFocus, resolveStyle, styleContrast, unreachableFocus } from './checks';
import { frameFor, layoutScreen } from './layout';
import {
  addAction,
  addElement,
  createScreen,
  deleteElement,
  deleteScreen,
  deleteSet,
  deleteThemeStyle,
  duplicateElement,
  findElement,
  moveAction,
  moveElement,
  newElement,
  removeAction,
  removeLayer,
  reorderElement,
  setAction,
  setElementField,
  setThemeStyle,
  type Json,
} from './model';
import { snapValue } from './snap';
import { SCREEN_TEMPLATES } from './templates';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

async function setup(): Promise<DocumentStore> {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  return createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });
}

describe('comandos do Editor de telas', () => {
  it('cria uma tela a partir de um modelo e desfaz em um passo', async () => {
    const store = await setup();
    const template = SCREEN_TEMPLATES.find((t) => t.id === 'classic')!.build();
    runCommand(store, createScreen, { id: 'inicio2', kind: 'title', template });
    const screen = store.getState().doc.ui.inicio2!;
    expect(screen.kind).toBe('title');
    expect(findElement(screen, 'btn_new_game')).not.toBeNull();
    store.undo();
    expect(store.getState().doc.ui.inicio2).toBeUndefined();
  });

  it('recusa id repetido de tela e de elemento', async () => {
    const store = await setup();
    expect(() => createScreen.build(store.getState().doc, { id: 'title', kind: 'custom' })).toThrow(/Já existe/);
    expect(() => createScreen.build(store.getState().doc, { id: 'Ruim Nome', kind: 'custom' })).toThrow(/minúsculas/);
    expect(() => addElement.build(store.getState().doc, { screenId: 'title', element: newElement('label', 'logo') })).toThrow(/Já existe/);
    expect(() => addElement.build(store.getState().doc, { screenId: 'title', element: newElement('label', 'x'), parentId: 'logo' })).toThrow(/container/);
  });

  it('move com arredondamento e limite de 0 a 1', async () => {
    const store = await setup();
    runCommand(store, moveElement, { screenId: 'title', elementId: 'logo', position: [1.4, 0.123456789] });
    expect(findElement(store.getState().doc.ui.title!, 'logo')!.element.position).toEqual([1, 0.1235]);
  });

  it('reordena e duplica elementos dentro de um container, com ids novos', async () => {
    const store = await setup();
    runCommand(store, reorderElement, { screenId: 'title', elementId: 'btn_quit', toIndex: 0 });
    const menu = findElement(store.getState().doc.ui.title!, 'menu')!.element;
    expect((menu.children as Json[])[0]!.id).toBe('btn_quit');
    runCommand(store, duplicateElement, { screenId: 'title', elementId: 'menu' });
    const ids: string[] = [];
    for (const e of store.getState().doc.ui.title!.elements as Json[]) ids.push(e.id as string);
    expect(ids).toContain('menu_2');
    expect(findElement(store.getState().doc.ui.title!, 'btn_quit_2')).not.toBeNull();
  });

  it('edita a lista de ações: adicionar, trocar, mover e remover', async () => {
    const store = await setup();
    const owner = { kind: 'screen' as const, screenId: 'title', elementId: 'btn_new_game' };
    runCommand(store, addAction, { owner, list: 'actions', action: { do: 'play_sfx', asset: 'sfx/click' } });
    runCommand(store, moveAction, { owner, list: 'actions', index: 1, toIndex: 0 });
    const el = () => findElement(store.getState().doc.ui.title!, 'btn_new_game')!.element;
    expect((el().actions as Json[]).map((a) => a.do)).toEqual(['play_sfx', 'new_game']);
    runCommand(store, setAction, { owner, list: 'actions', index: 0, field: 'asset', value: 'sfx/hover' });
    expect((el().actions as Json[])[0]!.asset).toBe('sfx/hover');
    runCommand(store, removeAction, { owner, list: 'actions', index: 0 });
    expect((el().actions as Json[]).map((a) => a.do)).toEqual(['new_game']);
    // gatilho que ainda não existia: cria a lista
    runCommand(store, addAction, { owner, list: 'on_hover', action: { do: 'play_sfx', asset: 'sfx/hover' } });
    expect(el().on_hover).toEqual([{ do: 'play_sfx', asset: 'sfx/hover' }]);
    runCommand(store, removeAction, { owner, list: 'on_hover', index: 0 });
    expect(el().on_hover).toBeUndefined();
  });

  it('só aceita ações no hotspot de cenário que existe e protege a camada do hotspot', async () => {
    const store = await setup();
    const doc = store.getState().doc;
    expect(() => addAction.build(doc, { owner: { kind: 'hotspot', setId: 'beach_title', hotspotId: 'nada' }, list: 'on_press', action: { do: 'play_sfx', asset: 'a' } })).toThrow(/não existe/);
    expect(() => removeLayer.build(doc, { setId: 'beach_title', layerId: 'lamp' })).toThrow(/hotspot/);
    expect(() => deleteSet.build(doc, { id: 'beach_title' })).toThrow(/fundo das telas/);
    runCommand(store, deleteScreen, { id: 'credits' });
    expect(store.getState().doc.ui.credits).toBeUndefined();
  });

  it('cria, edita e só exclui estilo que ninguém usa', async () => {
    const store = await setup();
    runCommand(store, setThemeStyle, { name: 'novo', style: { extends: 'button' } });
    expect(store.getState().doc.theme.styles).toHaveProperty('novo');
    runCommand(store, setElementField, { screenId: 'title', elementId: 'btn_quit', field: 'style', value: 'novo' });
    expect(() => deleteThemeStyle.build(store.getState().doc, { name: 'novo' })).toThrow(/em uso/);
    runCommand(store, setElementField, { screenId: 'title', elementId: 'btn_quit', field: 'style', value: undefined });
    runCommand(store, deleteThemeStyle, { name: 'novo' });
    expect(store.getState().doc.theme.styles).not.toHaveProperty('novo');
    expect(() => setElementField.build(store.getState().doc, { screenId: 'title', elementId: 'logo', field: 'type', value: 'label' })).toThrow();
    runCommand(store, deleteElement, { screenId: 'title', elementId: 'logo' });
    expect(findElement(store.getState().doc.ui.title!, 'logo')).toBeNull();
  });
});

describe('construtor de ações em frases', () => {
  it('descreve em palavras e traz parâmetros válidos', () => {
    expect(describeAction('actions', { do: 'open_screen', screen: 'settings' })).toBe('Ao clicar: abrir a tela “settings”');
    expect(describeAction('on_hover', { do: 'set_state', target: 'set:lamp', state: 'on' })).toBe('Ao passar o mouse: trocar a camada lamp para on');
    expect(describeAction('on_open', { do: 'quit', confirm: false, if: [{}] })).toContain('(se 1 condição)');
    expect(defaultAction('toggle_state', { target: 'lamp' })).toEqual({ do: 'toggle_state', target: 'lamp', states: ['default', 'on'] });
    // toda ação do schema tem frase
    expect(ACTION_SPECS.length).toBeGreaterThanOrEqual(29);
    expect(specOf('set_state')?.cosmetic).toBe(true);
    expect(specOf('new_game')?.cosmetic).toBeUndefined();
  });
});

describe('checagens', () => {
  it('a tela de título da demo não tem avisos de nome nem de foco', async () => {
    const store = await setup();
    const doc = store.getState().doc;
    const codes = checkScreen(doc, doc.ui.title!).map((c) => c.code);
    expect(codes).not.toContain('no_label');
    expect(codes).not.toContain('focus_unreachable');
  });

  it('avisa botão sem texto, contraste baixo e elemento fora da tela', async () => {
    const store = await setup();
    runCommand(store, setThemeStyle, { name: 'apagado', style: { extends: 'button', fill: { normal: '#777777' }, text_color: { normal: '#888888' } } });
    runCommand(store, createScreen, { id: 'teste', kind: 'custom' });
    runCommand(store, addElement, { screenId: 'teste', element: newElement('button', 'sem_nome', { text: '', style: 'apagado' }) });
    runCommand(store, addElement, { screenId: 'teste', element: newElement('image', 'faixa', { asset: 'ui/logo', size: [800, 100], position: [0.98, 0.5] }) });
    const doc = store.getState().doc;
    const checks = checkScreen(doc, doc.ui.teste!);
    const by = (code: string) => checks.filter((c) => c.code === code).map((c) => c.elementId);
    expect(by('no_label')).toEqual(['sem_nome']);
    expect(by('contrast')).toEqual(['sem_nome']);
    expect(by('off_screen')).toEqual(['faixa']);
    expect(styleContrast(doc, 'apagado')[0]!.ratio).toBeLessThan(4.5);
    expect(resolveStyle(doc, 'apagado')!.shape).toBe('rounded');
  });

  it('acha foco inalcançável e respeita os vizinhos explícitos', async () => {
    const store = await setup();
    runCommand(store, createScreen, { id: 'foco', kind: 'custom' });
    runCommand(store, addElement, { screenId: 'foco', element: newElement('button', 'a', { text: 'A', position: [0.1, 0.1] }) });
    runCommand(store, addElement, { screenId: 'foco', element: newElement('button', 'b', { text: 'B', position: [0.1, 0.4] }) });
    // um vizinho explícito que aponta para si mesmo deixa `b` sem entrada
    runCommand(store, setElementField, { screenId: 'foco', elementId: 'a', field: 'focus', value: { down: 'a' } });
    let doc = store.getState().doc;
    expect(unreachableFocus(doc, doc.ui.foco!)).toEqual(['b']);
    expect(checkScreen(doc, doc.ui.foco!).map((c) => c.code)).toContain('focus_unreachable');
    runCommand(store, setElementField, { screenId: 'foco', elementId: 'a', field: 'focus', value: { down: 'b' } });
    doc = store.getState().doc;
    expect(nextFocus(doc, doc.ui.foco!, 'a', 'down')).toBe('b');
    expect(nextFocus(doc, doc.ui.foco!, 'a', 'up')).toBeNull();
    expect(unreachableFocus(doc, doc.ui.foco!)).toEqual([]);
  });

  it('calcula a posição dos filhos de um container e do HUD que gruda na borda', async () => {
    const store = await setup();
    const doc = store.getState().doc;
    const rects = layoutScreen(doc, doc.ui.title!, frameFor(doc, '16:9'));
    const a = rects.get('btn_new_game')!;
    const b = rects.get('btn_load')!;
    expect(b.y).toBeGreaterThan(a.y + a.h);
    const wide = layoutScreen(doc, doc.ui.title!, frameFor(doc, '21:9')).get('btn_credits')!;
    const base = rects.get('btn_credits')!;
    // anchor: edge mantém a distância até a borda direita
    expect(frameFor(doc, '21:9').width - (wide.x + wide.w)).toBeCloseTo(frameFor(doc, '16:9').width - (base.x + base.w), 0);
  });
});

describe('encaixe', () => {
  it('prefere o alvo próximo, senão a grade', () => {
    expect(snapValue(0.502, [0.5], true)).toBe(0.5);
    expect(snapValue(0.31, [], true)).toBeCloseTo(0.3, 5);
    expect(snapValue(0.31, [], false)).toBe(0.31);
  });
});
