import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { DocumentBar } from '../document/DocumentBar';
import { MemoryFs } from '../project-manager/memory-fs';
import { SceneEditor } from '../scene-editor/SceneEditor';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
afterEach(cleanup);

function makeStore(): DocumentStore {
  const doc = {
    project: {}, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {},
    chapters: { c1: { id: 'c1', title: 'Cap 1' } }, characters: {}, scenes: {},
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}

describe('Importar roteiro no editor de cenas', () => {
  it('mostra a prévia, deixa recusar personagem novo e importa a cena', async () => {
    const store = makeStore();
    render(
      <>
        <DocumentBar store={store} />
        <SceneEditor store={store} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Import script' }));
    fireEvent.change(screen.getByLabelText('Script text'), { target: { value: '# Praia\n[background: sol]\nBob: Oi\n? sim\n? não' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(within(screen.getByRole('region', { name: 'Import script' })).getByRole('status')).toHaveTextContent('1 scene(s) with 3 step(s)');
    expect(screen.getByRole('checkbox', { name: 'Bob' })).toBeChecked();
    expect(screen.getByRole('list', { name: /Incomplete steps: 1/ })).toHaveTextContent("Cenário 'sol' não encontrado");

    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }));
    expect(screen.getByRole('list', { name: /Incomplete steps: 2/ })).toHaveTextContent("Personagem 'Bob' não foi criado");
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bob' }));

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Import script' })).toBeNull());
    const { scenes, characters } = store.getState().doc;
    expect(Object.values(scenes).map((s) => s.title)).toEqual(['Praia']);
    expect(Object.values(characters).map((c) => c.name)).toEqual(['Bob']);
    expect((Object.values(scenes)[0] as { chapter: string }).chapter).toBe('c1');
    expect(screen.getByDisplayValue('Praia')).toBeInTheDocument(); // a cena importada abre no editor
    fireEvent.click(screen.getByRole('button', { name: /^Undo: / }));
    expect(Object.keys(store.getState().doc.scenes)).toHaveLength(0);
  });

  it('avisa quando o texto não tem nenhuma cena com passos', () => {
    render(<SceneEditor store={makeStore()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Import script' }));
    fireEvent.change(screen.getByLabelText('Script text'), { target: { value: '# Vazia' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('status')).toHaveTextContent('Nothing to import');
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
  });
});
