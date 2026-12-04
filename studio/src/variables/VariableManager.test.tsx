import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { useReveal } from '../navigation/reveal';
import { MemoryFs } from '../project-manager/memory-fs';
import { VariableManager } from './VariableManager';
import { listVariables } from './model';

afterEach(cleanup);

function makeStore(extra: Partial<LogicalDocument> = {}): DocumentStore {
  const doc = {
    project: {},
    variables: { global: [{ key: 'player_money', name: 'Dinheiro', type: 'integer', default: 0 }, { key: 'met', type: 'boolean', default: false }] },
    theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: { c1: { id: 'c1', title: 'Cap 1' } },
    scenes: {
      s1: {
        id: 's1', chapter: 'c1', title: 'Praia',
        nodes: [
          { id: 'n1', type: 'line', text: 'Tenho {global.player_money} moedas' },
          { id: 'n2', type: 'set', variable: 'global.player_money', op: 'add', value: 5 },
        ],
      },
    },
    ...extra,
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}

describe('VariableManager', () => {
  it('lista por escopo, mostra os usos e renomeia em todo o projeto num passo de undo', () => {
    const store = makeStore();
    render(<VariableManager store={store} initialKey="player_money" />);
    expect(screen.getByRole('region', { name: 'Global' })).toBeInTheDocument();
    const uses = screen.getByRole('region', { name: 'Where it is used' });
    expect(within(uses).getAllByRole('listitem').length).toBe(2); // fala (passo 1) e efeito (passo 2)

    fireEvent.click(screen.getByRole('button', { name: 'Rename across the project' }));
    const form = screen.getByRole('form', { name: 'Rename across the project' });
    fireEvent.change(within(form).getByLabelText('New key'), { target: { value: 'coins' } });
    const steps = store.getState().undoStack.length;
    fireEvent.click(within(form).getByRole('button', { name: 'Rename' }));

    expect(store.getState().undoStack.length).toBe(steps + 1);
    const doc = store.getState().doc;
    expect(JSON.stringify(doc.scenes)).toContain('{global.coins}');
    expect(JSON.stringify(doc.scenes)).not.toContain('player_money');
    expect(listVariables(doc).find((e) => e.key === 'coins')?.def.renamed_from).toEqual(['player_money']);
    // a lista segue a variável renomeada
    expect(screen.getByRole('heading', { level: 3, name: 'Dinheiro' })).toBeInTheDocument();

    act(() => void store.undo());
    expect(listVariables(store.getState().doc).some((e) => e.key === 'player_money')).toBe(true);
  });

  it('recusa chave repetida e inválida e avisa de saves quando já houve release', () => {
    const store = makeStore({ project: { build: { signing: { save_key_id: 'abcdef12' } } } as never });
    render(<VariableManager store={store} initialKey="player_money" />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename across the project' }));
    const form = screen.getByRole('form', { name: 'Rename across the project' });
    expect(within(form).getByText(/Players who already have saves lose nothing/)).toBeInTheDocument();
    const ok = within(form).getByRole('button', { name: 'Rename' });
    fireEvent.change(within(form).getByLabelText('New key'), { target: { value: 'met' } });
    expect(ok).toBeDisabled();
    expect(within(form).getByText(/already uses this key/)).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('New key'), { target: { value: 'Moedas' } });
    expect(ok).toBeDisabled();
  });

  it('cria variável com a chave gerada do nome', () => {
    const store = makeStore();
    render(<VariableManager store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'New variable' }));
    const form = screen.getByRole('form', { name: 'New variable' });
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Nível de Pesca' } });
    expect((within(form).getByLabelText(/^Key/) as HTMLInputElement).value).toBe('nivel_de_pesca');
    fireEvent.click(within(form).getByRole('button', { name: 'Create' }));
    expect(listVariables(store.getState().doc).some((e) => e.rowId === 'global/nivel_de_pesca')).toBe(true);
  });

  it('só apaga variável sem usos, e variável de plugin é somente leitura', () => {
    const store = makeStore();
    render(
      <VariableManager
        store={store}
        initialKey="met"
        plugins={[{ pluginId: 'vnstudio.fishing', namespace: 'fishing', pluginName: 'Fishing Minigame', variables: [{ key: 'total_caught', name: 'Peixes pescados', type: 'integer' }] }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm: delete/ }));
    expect(listVariables(store.getState().doc).some((e) => e.key === 'met')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Peixes pescados/ }));
    expect(screen.getByText(/controlled by the plugin Fishing Minigame/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rename across the project' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Dinheiro/ }));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
  });

  it('"Ir até lá" de um uso pede o passo da cena ao editor dono', () => {
    const store = makeStore();
    render(<VariableManager store={store} initialKey="player_money" />);
    fireEvent.click(within(screen.getByRole('region', { name: 'Where it is used' })).getAllByRole('button', { name: 'Go there' })[1]!);
    expect(useReveal.getState().target).toEqual({ kind: 'scene', sceneId: 's1', nodeId: 'n2' });
  });
});
