import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { DocumentBar } from '../document/DocumentBar';
import { MemoryFs } from '../project-manager/memory-fs';
import { ChapterManager } from './ChapterManager';

afterEach(cleanup);
function makeStore(): DocumentStore {
  const doc = {
    project: { chapters: ['c1', 'c2'] }, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: { c1: { id: 'c1', title: 'Praia' }, c2: { id: 'c2', title: 'Festival' } },
    scenes: {
      s1: { id: 's1', chapter: 'c1', title: 'Chegada', nodes: [{ id: 'n', type: 'end' }] },
      s2: { id: 's2', chapter: 'c1', title: 'Mestre', nodes: [{ id: 'n', type: 'end' }] },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const scene = (s: DocumentStore, id: string) => s.getState().doc.scenes[id] as { scheduling?: Record<string, unknown>; chapter: string };
/** Escolhe uma ação no menu "⋯" da cena. */
const act = (id: string, item: string) => {
  fireEvent.click(within(row(id)).getByRole('button', { name: /^Actions/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const row = (id: string) => document.querySelector(`[data-scene="${id}"]`) as HTMLElement;

describe('ChapterManager', () => {
  it('lista as cenas do capítulo e aplica uma predefinição', () => {
    const store = makeStore();
    render(
      <>
        <DocumentBar store={store} />
        <ChapterManager store={store} />
      </>,
    );
    expect(document.querySelectorAll('[data-scene]')).toHaveLength(2);
    fireEvent.change(within(row('s1')).getByLabelText('Schedule'), { target: { value: 'manual' } });
    expect(scene(store, 's1').scheduling).toEqual({ mode: 'manual' });
    fireEvent.change(within(row('s2')).getByLabelText('Schedule'), { target: { value: 'important' } });
    expect(within(row('s2')).getByText('High')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Undo: / }));
    expect(scene(store, 's2').scheduling).toBeUndefined();
  });

  it('painel avançado: prioridade fora da lista mostra o rótulo mais próximo e o número', () => {
    const store = makeStore();
    render(<ChapterManager store={store} />);
    fireEvent.click(within(row('s1')).getByRole('button', { name: 'Chegada' }));
    fireEvent.change(within(row('s1')).getByLabelText('Priority'), { target: { value: '120' } });
    expect(scene(store, 's1').scheduling).toEqual({ priority: 120 });
    expect(within(row('s1')).getByText('Normal (120)')).toBeInTheDocument();
    fireEvent.click(within(row('s1')).getByLabelText('Unlimited'));
    expect(scene(store, 's1').scheduling?.max_plays).toBeNull();
    expect(within(row('s1')).getByLabelText('Schedule')).toHaveValue('custom');
  });

  it('cria grupo e capítulo, e liga a cena ao grupo', () => {
    const store = makeStore();
    render(<ChapterManager store={store} />);
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Evento da noite' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create scene group' }));
    fireEvent.click(within(row('s2')).getByRole('button', { name: 'Mestre' }));
    fireEvent.click(within(row('s2')).getByLabelText('Evento da noite'));
    expect(scene(store, 's2').scheduling?.exclusive_groups).toEqual(['evento_da_noite']);
    expect(document.querySelector('[data-group="evento_da_noite"]')?.textContent).toContain('Evento da noite (Mestre)');
    fireEvent.click(screen.getAllByRole('button', { name: 'New chapter' })[0]!);
    expect(Object.keys(store.getState().doc.chapters)).toHaveLength(3);
  });

  it('escolher "tocar cena de reserva" grava completion válido', () => {
    const store = makeStore();
    render(<ChapterManager store={store} />);
    fireEvent.change(screen.getByLabelText('When no scene can happen'), { target: { value: 'scene' } });
    expect(store.getState().doc.chapters.c1).toMatchObject({ completion: { on_exhausted: 'scene', fallback_scene: 's1' } });
    fireEvent.change(screen.getByLabelText('Fallback scene'), { target: { value: 's2' } });
    expect(store.getState().doc.chapters.c1).toMatchObject({ completion: { fallback_scene: 's2' } });
  });

  it('condições de agendamento e de conclusão vêm do Condition Editor, sem JSON', () => {
    const store = makeStore();
    const doc = store.getState().doc;
    (doc as unknown as { variables: unknown }).variables = { global: [{ key: 'skill', name: 'Habilidade', type: 'integer', default: 0 }] };
    render(<ChapterManager store={store} />);
    fireEvent.click(within(row('s1')).getByRole('button', { name: 'Chegada' }));
    fireEvent.click(within(row('s1')).getByRole('button', { name: 'Add condition' }));
    expect((scene(store, 's1').scheduling?.conditions as { variable: string }[])[0]?.variable).toBe('global.skill');
    const legend = screen.getByText('The chapter ends when');
    fireEvent.click(within(legend.closest('fieldset') as HTMLElement).getByRole('button', { name: 'Add condition' }));
    expect(store.getState().doc.chapters.c1).toMatchObject({ completion: { conditions: [{ variable: 'global.skill' }] } });
  });

  it('condição vazia diz o que acontece em cada lugar, e grupo vazio avisa que vale sempre', () => {
    const store = makeStore();
    render(<ChapterManager store={store} initialSceneId="s2" />);
    fireEvent.click(screen.getByText('Chapter rules'));
    expect(screen.getByText('No condition: the chapter ends when its scenes run out.')).toBeVisible();
    // chegou por "Ir até lá": o agendamento da cena já está aberto
    expect(within(row('s2')).getByText('No condition: the scene can play when its turn comes.')).toBeVisible();
    fireEvent.click(within(row('s2')).getByRole('button', { name: 'Add condition group' }));
    expect(within(row('s2')).getByText(/Empty group: always met/)).toBeVisible();
  });

  it('apagar cena confirma, diz quem leva a ela e desfaz a ligação num passo só', () => {
    const store = makeStore();
    store.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/@n/then', value: { scene: 's2' } }] as never, { label: 'x' });
    render(<ChapterManager store={store} />);
    act('s2', 'Delete');
    const dialog = screen.getByRole('dialog', { name: 'Delete “Mestre”?' });
    expect(dialog).toHaveTextContent('These scenes lead to it and will go back to scene selection: Chegada.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(store.getState().doc.scenes.s2).toBeDefined();
    act('s2', 'Delete');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete scene' }));
    expect(store.getState().doc.scenes.s2).toBeUndefined();
    expect((store.getState().doc.scenes.s1 as { nodes: { then: unknown }[] }).nodes[0]!.then).toBe('schedule');
    store.undo();
    expect((store.getState().doc.scenes.s1 as { nodes: { then: unknown }[] }).nodes[0]!.then).toEqual({ scene: 's2' });
  });

  it('mover cena chamada por outra pergunta; "juntas" leva as duas', () => {
    const store = makeStore();
    store.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/@n/then', value: { scene: 's2' } }] as never, { label: 'x' });
    render(<ChapterManager store={store} initialSceneId="s2" />);
    fireEvent.change(within(row('s2')).getByLabelText('Chapter'), { target: { value: 'c2' } });
    const dialog = screen.getByRole('dialog', { name: 'Move “Mestre”?' });
    expect(dialog).toHaveTextContent('“Chegada” leads to “Mestre”');
    expect(scene(store, 's2').chapter).toBe('c1');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move the 2 scenes together' }));
    expect([scene(store, 's1').chapter, scene(store, 's2').chapter]).toEqual(['c2', 'c2']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('apagar capítulo: pede confirmação, avisa e deixa as cenas como globais ou apaga junto (F4.2)', () => {
    const store = makeStore();
    render(<ChapterManager store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete chapter…' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Delete the chapter “Praia”?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(store.getState().doc.chapters.c1).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Delete chapter…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete chapter' }));
    expect(store.getState().doc.chapters.c1).toBeUndefined();
    expect((store.getState().doc.scenes.s1 as { chapter: unknown }).chapter).toBeNull();
    // o capítulo que sobrou não pode ser apagado
    expect(screen.getByRole('button', { name: 'Delete chapter…' })).toBeDisabled();
  });
});
