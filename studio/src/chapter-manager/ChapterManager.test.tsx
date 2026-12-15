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
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'evening_event' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add group' }).at(-1)!);
    fireEvent.click(within(row('s2')).getByRole('button', { name: 'Mestre' }));
    fireEvent.click(within(row('s2')).getByLabelText('evening_event'));
    expect(scene(store, 's2').scheduling?.exclusive_groups).toEqual(['evening_event']);
    expect(document.querySelector('[data-group="evening_event"]')?.textContent).toContain('Mestre');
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
    fireEvent.click(within(row('s1')).getByRole('button', { name: /Add condition/ }));
    expect((scene(store, 's1').scheduling?.conditions as { variable: string }[])[0]?.variable).toBe('global.skill');
    const legend = screen.getByText('The chapter ends when');
    fireEvent.click(within(legend.closest('fieldset') as HTMLElement).getByRole('button', { name: /Add condition/ }));
    expect(store.getState().doc.chapters.c1).toMatchObject({ completion: { conditions: [{ variable: 'global.skill' }] } });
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
