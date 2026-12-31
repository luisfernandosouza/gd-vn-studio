import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupIdFor, linearStory, moveChapter } from '../chapter-manager/commands';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { commitSave, type DiskState } from '../document/logical-document';
import { useI18n } from '../i18n';
import { MemoryFs } from '../project-manager/memory-fs';
import { runCommand } from '../scene-editor/commands';
import { TitleInput } from './NameInput';
import { StoryTree } from './StoryTree';
import { orderedChapterIds, orderedScenes } from './structure';

const newDisk = (): DiskState => ({ entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() }) as unknown as DiskState;

/** Três capítulos em sequência (A → B → C), com cenas em A e B. */
function makeStore(): DocumentStore {
  const end = [{ id: 'n', type: 'end', then: 'schedule' }];
  const doc = {
    project: { start_chapter: 'a', chapters: ['a', 'b', 'c'] }, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: {
      a: { id: 'a', title: 'Praia', entry_scene: 's1', next: [{ chapter: 'b', priority: 70 }] },
      b: { id: 'b', title: 'Festival', next: [{ chapter: 'c' }] },
      c: { id: 'c', title: 'Fim' },
    },
    scenes: {
      s1: { id: 's1', chapter: 'a', title: 'Chegada', nodes: end },
      s2: { id: 's2', chapter: 'a', title: 'Farol', scheduling: { mode: 'manual' }, nodes: end },
      s3: { id: 's3', chapter: 'a', title: 'Noite', nodes: end },
      s4: { id: 's4', chapter: 'b', title: 'Dança', nodes: end },
    },
  } as unknown as LogicalDocument;
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk: newDisk(), saveDelayMs: 1e9 });
}
const shown = () => screen.queryAllByRole('treeitem').map((r) => r.querySelector('.st-name')?.textContent);
const row = (title: string) => screen.getByText(title, { selector: '.st-name' }).closest('[role=treeitem]') as HTMLElement;
const inChapter = (s: DocumentStore, id: string) => orderedScenes(s.getState().doc).filter((x) => x.chapter === id).map((x) => x.id);
const next = (s: DocumentStore, id: string) => ((s.getState().doc.chapters[id] as { next?: { chapter: string }[] }).next ?? []).map((n) => n.chapter);
const setup = (props: Partial<Parameters<typeof StoryTree>[0]> = {}) => {
  const store = makeStore();
  const onScene = vi.fn();
  const onChapter = vi.fn();
  render(<StoryTree store={store} here="editor" sceneId="s1" onScene={onScene} onChapter={onChapter} run={(fn) => fn()} {...props} />);
  return { store, onScene, onChapter };
};
/** Arrasta uma linha até outra; cada linha tem 20 px de altura. */
const drag = (from: string, to: string, part: 'top' | 'bottom') => {
  const rows = screen.getAllByRole('treeitem');
  rows.forEach((r, i) => vi.spyOn(r, 'getBoundingClientRect').mockReturnValue({ top: i * 20, bottom: i * 20 + 20, height: 20, left: 0, right: 100, width: 100 } as DOMRect));
  const y = (title: string) => rows.indexOf(row(title)) * 20;
  fireEvent.pointerDown(row(from), { button: 0, buttons: 1, clientY: y(from) + 10 });
  fireEvent.pointerMove(row(from), { buttons: 1, clientY: y(from) + 16 });
  fireEvent.pointerMove(row(from), { buttons: 1, clientY: y(to) + (part === 'top' ? 3 : 17) });
  fireEvent.pointerUp(row(from), { button: 0, clientY: y(to) });
};

beforeEach(() => useI18n.setState({ locale: 'en' }));
afterEach(cleanup);

describe('árvore de capítulos e cenas (Req §15.2)', () => {
  it('diz o papel de cada item, recolhe um capítulo e a busca enxerga o que está recolhido', () => {
    const { onScene } = setup();
    expect(row('Praia')).toHaveAccessibleName('Praia, scenes: 3, the game starts in this chapter');
    expect(row('Chegada')).toHaveAccessibleName('Chegada, opening scene of the chapter');
    expect(row('Farol')).toHaveAccessibleName('Farol, only plays when another scene calls it');
    fireEvent.click(row('Praia'));
    expect(shown()).toEqual(['Praia', 'Festival', 'Dança', 'Fim']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'far' } });
    expect(shown()).toEqual(['Praia', 'Farol']);
    fireEvent.click(row('Farol'));
    expect(onScene).toHaveBeenCalledWith('s2');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all chapters' }));
    expect(shown()).toEqual(['Praia', 'Festival', 'Fim']);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all chapters' }));
    expect(shown()).toHaveLength(7);
  });

  it('arrastar uma cena muda a ordem dela; em outro capítulo, muda de capítulo; um passo de desfazer', () => {
    const { store, onScene } = setup();
    drag('Noite', 'Chegada', 'top');
    expect(inChapter(store, 'a')).toEqual(['s3', 's1', 's2']);
    // o modo da cena que não foi mexida continua, e soltar o arraste não abre a cena
    expect(store.getState().doc.scenes.s2).toMatchObject({ scheduling: { mode: 'manual' } });
    expect(onScene).not.toHaveBeenCalled();
    store.undo();
    expect(inChapter(store, 'a')).toEqual(['s1', 's2', 's3']);
    drag('Noite', 'Dança', 'bottom');
    expect(inChapter(store, 'b')).toEqual(['s4', 's3']);
    store.undo();
    expect(inChapter(store, 'b')).toEqual(['s4']);
  });

  it('depois de um arraste, um clique sem ponteiro (leitor de tela) volta a abrir a cena', async () => {
    const { onScene } = setup();
    drag('Noite', 'Chegada', 'top');
    await new Promise((r) => setTimeout(r));
    fireEvent.click(row('Farol'));
    expect(onScene).toHaveBeenCalledWith('s2');
  });

  it('teclado: setas andam, Alt+setas movem e o foco segue o item; F2 renomeia', () => {
    const { store } = setup();
    row('Chegada').focus();
    fireEvent.keyDown(row('Chegada'), { key: 'ArrowDown' });
    expect(row('Farol')).toHaveFocus();
    fireEvent.keyDown(row('Farol'), { key: 'ArrowUp', altKey: true });
    expect(inChapter(store, 'a')).toEqual(['s2', 's1', 's3']);
    expect(row('Farol')).toHaveFocus();
    fireEvent.keyDown(row('Farol'), { key: 'ArrowLeft' });
    expect(row('Praia')).toHaveFocus();
    fireEvent.keyDown(row('Praia'), { key: 'F2' });
    const box = screen.getByRole('textbox', { name: 'New chapter name' });
    fireEvent.change(box, { target: { value: 'Costa' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(store.getState().doc.chapters.a).toMatchObject({ title: 'Costa' });
  });

  it('cria cena no capítulo da cena aberta e já pede o nome', () => {
    const { store, onScene } = setup({ sceneId: 's4' });
    fireEvent.click(screen.getByRole('button', { name: 'New scene' }));
    expect(inChapter(store, 'b')).toHaveLength(2);
    expect(onScene).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: 'New scene name' })).toBeVisible();
  });

  it('mover uma cena chamada por outra pergunta antes, também no arraste', () => {
    const { store } = setup();
    store.applyEdit([{ op: 'replace', path: '/scenes/s1/nodes/@n/then', value: { scene: 's2' } }] as never, { label: 'x', autoTest: true });
    drag('Farol', 'Dança', 'top');
    expect(within(screen.getByRole('dialog', { name: 'Move “Farol”?' })).getByText(/“Chegada” leads to “Farol”/)).toBeVisible();
    expect(inChapter(store, 'b')).toEqual(['s4']);
  });
});

describe('ordem dos capítulos', () => {
  it('numa história em sequência, o que toca acompanha a lista, e a prioridade da ligação fica', () => {
    const store = makeStore();
    expect(linearStory(store.getState().doc)).toBe(true);
    runCommand(store, moveChapter, { chapterId: 'c', toIndex: 0 });
    expect(orderedChapterIds(store.getState().doc)).toEqual(['c', 'a', 'b']);
    expect([next(store, 'c'), next(store, 'a'), next(store, 'b')]).toEqual([['a'], ['b'], []]);
    expect(store.getState().doc.project).toMatchObject({ start_chapter: 'c' });
    expect(store.getState().doc.chapters.a).toMatchObject({ next: [{ chapter: 'b', priority: 70 }] });
    store.undo();
    expect(linearStory(store.getState().doc)).toBe(true);
    expect(orderedChapterIds(store.getState().doc)).toEqual(['a', 'b', 'c']);
  });

  it('com ramificação, só a lista muda, e a árvore avisa', () => {
    const { store } = setup();
    store.applyEdit([{ op: 'add', path: '/chapters/a/next/-', value: { chapter: 'c' } }] as never, { label: 'x' });
    drag('Fim', 'Praia', 'top');
    expect(orderedChapterIds(store.getState().doc)).toEqual(['c', 'a', 'b']);
    expect(next(store, 'a')).toEqual(['b', 'c']);
    expect(store.getState().doc.project).toMatchObject({ start_chapter: 'a' });
    expect(screen.getByText(/The list order changed/)).toBeVisible();
  });
});

it('nome de grupo livre vira um id válido e único', () => {
  const store = makeStore();
  const doc = store.getState().doc;
  expect(groupIdFor(doc, 'a', 'Evento da noite')).toBe('evento_da_noite');
  expect(groupIdFor(doc, 'a', '夜のイベント')).toBe('grupo');
  expect(groupIdFor(doc, 'a', '2º dia!')).toBe('dia');
  store.applyEdit([{ op: 'add', path: '/chapters/a/exclusive_groups', value: [{ id: 'dia' }] }] as never, { label: 'x' });
  expect(groupIdFor(store.getState().doc, 'a', 'Dia')).toBe('dia_2');
});

it('título apagado volta ao anterior ao sair do campo', () => {
  const write = vi.fn();
  render(<TitleInput label="T" value="Praia" onWrite={write} />);
  const box = screen.getByRole('textbox', { name: 'T' });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: '' } });
  expect(write).not.toHaveBeenCalledWith('');
  fireEvent.blur(box);
  expect(box).toHaveValue('Praia');
});

it('apagar a última cena de uma pasta apaga a pasta; com outro arquivo dentro, ela fica', async () => {
  const fs = new MemoryFs();
  for (const f of ['scenes/ch01/a.json', 'scenes/ch02/b.json', 'scenes/ch02/notas.txt', 'scenes/c.json']) await fs.writeText(`/p/${f}`, '{}');
  await commitSave(fs, '/p', { writes: new Map(), deletes: ['scenes/ch01/a.json', 'scenes/ch02/b.json', 'scenes/c.json'] }, newDisk());
  expect((await fs.readDir('/p/scenes')).map((e) => e.name)).toEqual(['ch02']);
});
