import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { SceneEditor } from './SceneEditor';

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
    project: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {},
    variables: {
      global: [
        { key: 'player_money', name: 'Dinheiro', type: 'integer', default: 0, constraints: { min: 0, max: 99999 } },
        { key: 'fishing_won', name: 'Venceu', type: 'boolean', default: false },
        { key: 'mood', name: 'Humor', type: 'enum', constraints: { values: ['calm', 'angry'] } },
      ],
      character: [{ key: 'affection', name: 'Afeição', type: 'integer' }],
    },
    chapters: { c1: { id: 'c1', title: 'Cap', variables: [{ key: 'days_passed', type: 'integer' }] } },
    characters: { alice: { id: 'alice', key: 'alice', name: 'Alice' } },
    scenes: {
      s1: {
        id: 's1', chapter: 'c1', title: 'Praia',
        nodes: [
          {
            id: 'n1', type: 'choice',
            options: [{
              id: 'o1', text: 'Pescar', goto: 'n3',
              visible_if: [{ variable: 'global.player_money', operator: 'greater_than_or_equal', value: 50 }],
              effects: [{ op: 'add', variable: 'character.alice.affection', value: 5 }],
            }],
          },
          { id: 'n2', type: 'branch', cases: [{ id: 'k1', goto: 'n3', conditions: { any: [{ variable: 'global.fishing_won', operator: 'equals', value: true }, { variable: 'character.alice.affection', operator: 'greater_than', value: 20 }] } }] },
          { id: 'n3', type: 'plugin', activity: 'fishing.game', on_result: { effects: [{ op: 'add', variable: 'global.player_money', value: { fn: 'floor', args: [{ fn: 'div', args: [{ result: 'score' }, 10] }] } }] } },
        ],
      },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const scene = (s: DocumentStore) => s.getState().doc.scenes.s1 as unknown as { nodes: Record<string, unknown>[] };
const node = (s: DocumentStore, i: number) => scene(s).nodes[i] as Record<string, unknown> & { options: Record<string, unknown>[]; cases: Record<string, unknown>[] };
const open = (id: string) => within(document.querySelector(`[data-node="${id}"]`) as HTMLElement);

function select(id: string) {
  const row = document.querySelector(`.se-script li[data-node="${id}"]`) ?? document.querySelector(`[data-node="${id}"]`);
  fireEvent.click(row!.querySelector('.se-row') ?? row!);
}

describe('Condition Editor em frases', () => {
  it('mostra e edita a condição de uma opção, sem JSON', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n1');
    const insp = within(document.querySelector('.se-inspector') as HTMLElement);
    expect(document.querySelector('.se-inspector .se-json')).toBeNull();
    const group = insp.getByRole('group', { name: 'Visible if' });
    expect(within(group).getByDisplayValue('Dinheiro')).toBeTruthy();
    expect(within(group).getByDisplayValue('is at least')).toBeTruthy();
    fireEvent.change(within(group).getByLabelText('Value'), { target: { value: '80' } });
    expect(node(store, 0).options[0]!.visible_if).toEqual([{ variable: 'global.player_money', operator: 'greater_than_or_equal', value: 80 }]);
    // trocar a comparação mantém o tipo
    fireEvent.change(within(group).getByLabelText('Comparison'), { target: { value: 'is_default' } });
    expect(node(store, 0).options[0]!.visible_if).toEqual([{ variable: 'global.player_money', operator: 'is_default' }]);
    store.undo();
    expect((node(store, 0).options[0]!.visible_if as { operator: string }[])[0]!.operator).toBe('greater_than_or_equal');
  });

  it('adiciona condição e remove até a lista sumir do JSON (campo opcional)', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n1');
    const group = within(screen.getByRole('group', { name: 'Visible if' }));
    fireEvent.click(group.getByRole('button', { name: 'Add condition' }));
    expect((node(store, 0).options[0]!.visible_if as unknown[]).length).toBe(2);
    for (let i = 0; i < 2; i++) fireEvent.click(within(screen.getByRole('group', { name: 'Visible if' })).getAllByRole('button', { name: 'Remove' })[0]!);
    expect(node(store, 0).options[0]!.visible_if).toBeUndefined();
  });

  it('grupos "pelo menos uma": troca para "todas" e preserva as condições', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n2');
    const group = within(screen.getByRole('group', { name: 'Conditions' }));
    expect(group.getByDisplayValue('At least one of these is true')).toBeTruthy();
    fireEvent.change(group.getByLabelText('Group type'), { target: { value: 'all' } });
    const cond = node(store, 1).cases[0]!.conditions as { all: unknown[] };
    expect(cond.all).toHaveLength(2);
  });

  it('atalho "cena já aconteceu" e comparação com outra variável do mesmo tipo', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n2');
    const group = within(screen.getByRole('group', { name: 'Conditions' }));
    fireEvent.change(group.getAllByLabelText('Shortcut…').at(-1)!, { target: { value: 'scene' } });
    const cond = node(store, 1).cases[0]!.conditions as unknown[];
    expect(cond[1]).toEqual({ variable: 'sys.scenes.s1.plays', operator: 'greater_than', value: 0 });
    // o segundo item (a cena) compara com outra variável inteira
    const kinds = within(screen.getByRole('group', { name: 'Conditions' })).getAllByLabelText('Value type');
    fireEvent.change(kinds.at(-1)!, { target: { value: 'var' } });
    const second = (node(store, 1).cases[0]!.conditions as { value: { var: string } }[])[1]!;
    expect(second.value).toEqual({ var: expect.stringMatching(/^(global\.player_money|character\.alice\.affection|chapter\.days_passed|sys\.)/) });
  });
});

describe('efeitos em frases', () => {
  it('mostra "Aumentar Alice: Afeição por 5" e edita o valor e a operação', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n1');
    const fx = within(screen.getByRole('group', { name: 'Effects' }));
    expect(fx.getByDisplayValue('Increase')).toBeTruthy();
    expect(fx.getByDisplayValue('Alice: Afeição')).toBeTruthy();
    fireEvent.change(fx.getByLabelText('Value'), { target: { value: '7' } });
    expect(node(store, 0).options[0]!.effects).toEqual([{ op: 'add', variable: 'character.alice.affection', value: 7 }]);
    fireEvent.change(fx.getByLabelText('Effect'), { target: { value: 'reset' } });
    expect(node(store, 0).options[0]!.effects).toEqual([{ op: 'reset', variable: 'character.alice.affection' }]);
  });

  it('trocar para variável booleana ajusta a operação e o valor; novo efeito usa a primeira variável', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n1');
    const fx = () => within(screen.getByRole('group', { name: 'Effects' }));
    fireEvent.change(fx().getByLabelText('Variable'), { target: { value: 'global.fishing_won' } });
    expect(node(store, 0).options[0]!.effects).toEqual([{ op: 'set', variable: 'global.fishing_won', value: false }]);
    fireEvent.click(fx().getByRole('button', { name: 'Add effect' }));
    expect((node(store, 0).options[0]!.effects as unknown[])[1]).toEqual({ op: 'set', variable: 'global.player_money', value: 0 });
  });

  it('on_result: edita a conta aninhada e o campo do resultado do plugin', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    select('n3');
    const fx = within(screen.getByRole('group', { name: 'On result' }));
    expect(fx.getByDisplayValue('floor')).toBeTruthy();
    expect(fx.getByDisplayValue('÷ (div)')).toBeTruthy();
    fireEvent.change(fx.getByLabelText('Result field'), { target: { value: 'points' } });
    const effects = (node(store, 2).on_result as { effects: { value: { args: { args: unknown[] }[] } }[] }).effects;
    expect(effects[0]!.value.args[0]!.args[0]).toEqual({ result: 'points' });
    expect(open('n3')).toBeTruthy();
  });

  it('condição "o evento aconteceu" escolhe entre os eventos declarados do projeto (F3.4)', () => {
    const store = makeStore();
    (store.getState().doc.project as Record<string, unknown>).events = [{ name: 'story.peixe' }, { name: 'story.sorvete' }];
    render(<SceneEditor store={store} />);
    select('n1');
    const group = within(screen.getByRole('group', { name: 'Visible if' }));
    fireEvent.change(group.getByLabelText('Shortcut…'), { target: { value: 'event' } });
    const box = group.getByLabelText('Event name') as HTMLSelectElement;
    expect(box.tagName).toBe('SELECT');
    expect([...box.options].map((o) => o.value)).toEqual(['', 'story.peixe', 'story.sorvete']);
    fireEvent.change(box, { target: { value: 'story.sorvete' } });
    expect((node(store, 0).options[0]!.visible_if as unknown[]).at(-1)).toEqual({ event_since_last_selection: 'story.sorvete' });
  });

  it('condição "o minijogo terminou" também oferece os eventos que os plugins emitem, agrupados por plugin (F3.4)', () => {
    const store = makeStore();
    (store.getState().doc.project as Record<string, unknown>).events = [{ name: 'story.peixe' }];
    const manifests = new Map([['fishing', { id: 'fishing', namespace: 'fishing', name: 'Pesca', events: { emits: [{ name: 'fishing.completed' }] } }]]);
    render(<SceneEditor store={store} manifests={manifests as never} />);
    select('n1');
    const group = within(screen.getByRole('group', { name: 'Visible if' }));
    fireEvent.change(group.getByLabelText('Shortcut…'), { target: { value: 'event' } });
    const box = group.getByLabelText('Event name') as HTMLSelectElement;
    expect([...box.querySelectorAll('optgroup')].map((g) => `${g.label}: ${[...g.querySelectorAll('option')].map((o) => o.value).join(',')}`)).toEqual(['Story events: story.peixe', 'Pesca: fishing.completed']);
    fireEvent.change(box, { target: { value: 'fishing.completed' } });
    expect((node(store, 0).options[0]!.visible_if as unknown[]).at(-1)).toEqual({ event_since_last_selection: 'fishing.completed' });
  });
});
