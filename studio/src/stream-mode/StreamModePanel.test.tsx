import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { useReveal } from '../navigation/reveal';
import { MemoryFs } from '../project-manager/memory-fs';
import { EditorCtx, type EditorContext } from '../scene-editor/context';
import { NodeInspector } from '../scene-editor/NodeInspector';
import { SceneEditor } from '../scene-editor/SceneEditor';
import { canCensor, collectMarks, stepView, viewAsset, viewText } from './model';
import { StreamModePanel } from './StreamModePanel';
import { useStreamView } from './view';
import { useI18n } from '../i18n';

// Estas telas são testadas em português (o texto que o autor lê).
useI18n.setState({ locale: 'pt-BR' });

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

function makeStore(extra: Partial<LogicalDocument> = {}): DocumentStore {
  const doc = {
    project: {}, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {},
    assets: {
      'cg/noite': { path: 'cg/noite.png', type: 'background', censored: { replace_with: 'cg/noite_safe' } },
      'cg/noite_safe': { path: 'cg/noite_safe.png', type: 'background' },
      'sfx/gemido': { path: 'sfx/gemido.ogg', type: 'audio_sfx', censored: { hide: true } },
      'bg/dia': { path: 'bg/dia.png', type: 'background' },
    },
    sets: {}, chapters: { c1: { id: 'c1', title: 'Verão' } },
    characters: { alice: { id: 'alice', name: 'Alice' } },
    scenes: {
      s1: {
        id: 's1', chapter: 'c1', title: 'Praia',
        nodes: [
          { id: 'n1', type: 'line', speaker: 'alice', text: 'Texto explícito.', censored_text: 'Texto para todas as idades.' },
          { id: 'n2', type: 'line', text: 'Descrição explícita.', censor: 'skip' },
          { id: 'n3', type: 'line', text: 'A noite passou.', censor: 'only' },
          { id: 'n4', type: 'choice', prompt: 'E agora?', censored_prompt: 'O que fazer?', options: [{ id: 'o1', text: 'Beijar', censored_text: 'Abraçar', goto: 'n5' }] },
          { id: 'n5', type: 'hide', character: 'alice', censor: 'skip' },
          { id: 'n6', type: 'end' },
        ],
      },
    },
    ...extra,
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}

beforeEach(() => {
  useStreamView.setState({ on: false });
  useReveal.setState({ target: null, seq: 0 });
});
afterEach(cleanup);

describe('modelo do modo stream (M7-02)', () => {
  it('lista assets, textos e passos marcados, cada um com o alvo do "ir até lá"', () => {
    const marks = collectMarks(makeStore().getState().doc);
    expect(marks.assets.map((m) => [m.where, m.effect])).toEqual([
      ['cg/noite', 'Trocado por cg/noite_safe'],
      ['sfx/gemido', 'Escondido no modo stream'],
    ]);
    expect(marks.texts.map((m) => m.what)).toEqual([
      expect.stringContaining('Alice'),
      expect.stringContaining('Pergunta'),
      expect.stringContaining('Opção'),
    ]);
    expect(marks.texts[0]!.target).toEqual({ kind: 'scene', sceneId: 's1', nodeId: 'n1' });
    expect(marks.steps.map((m) => m.effect)).toEqual(['Só sem censura', 'Só com censura', expect.stringContaining('sempre roda')]);
    expect(marks.total).toBe(8);
  });

  it('só os passos de apresentação aceitam a marca; esconder personagem e parar áudio não', () => {
    expect(canCensor({ type: 'line' })).toBe(true);
    expect(canCensor({ type: 'audio', action: 'play' })).toBe(true);
    expect(canCensor({ type: 'audio', action: 'stop' })).toBe(false);
    for (const type of ['hide', 'choice', 'interact', 'effects', 'branch', 'jump', 'emit', 'plugin', 'end']) expect(canCensor({ type })).toBe(false);
  });

  it('vista: texto, passo e asset conforme o interruptor', () => {
    expect(viewText(true, 'a', 'b')).toBe('b');
    expect(viewText(false, 'a', 'b')).toBe('a');
    expect(viewText(true, 'a', '')).toBe('a');
    expect(stepView(true, { type: 'line', censor: 'skip' })).toBe('skipped');
    expect(stepView(false, { type: 'line', censor: 'only' })).toBe('skipped');
    expect(stepView(true, { type: 'hide', censor: 'skip' })).toBe('runs');
    const doc = makeStore().getState().doc;
    expect(viewAsset(doc, true, 'cg/noite')).toEqual({ id: 'cg/noite_safe', changed: true });
    expect(viewAsset(doc, true, 'sfx/gemido')).toEqual({ id: null, changed: true });
    expect(viewAsset(doc, false, 'cg/noite')).toEqual({ id: 'cg/noite', changed: false });
  });
});

describe('StreamModePanel (M7-02)', () => {
  it('aceite: lista tudo que está marcado e leva até cada item', () => {
    render(<StreamModePanel store={makeStore()} />);
    expect(screen.getByText('8 itens marcados.')).toBeInTheDocument();
    const assets = screen.getByRole('region', { name: 'Assets' });
    expect(within(assets).getByText('Trocado por cg/noite_safe')).toBeInTheDocument();
    fireEvent.click(within(assets).getByRole('button', { name: /Ir até cg\/noite:/ }));
    expect(useReveal.getState().target).toEqual({ kind: 'asset', assetId: 'cg/noite' });
    const texts = screen.getByRole('region', { name: 'Falas, perguntas e opções' });
    fireEvent.click(within(texts).getAllByRole('button', { name: /Ir até/ })[0]!);
    expect(useReveal.getState().target).toEqual({ kind: 'scene', sceneId: 's1', nodeId: 'n1' });
  });

  it('aceite: "Ver como modo stream" liga e desliga a vista sem alterar o projeto', () => {
    const store = makeStore();
    const before = store.getState().doc;
    render(<StreamModePanel store={store} />);
    const toggle = screen.getByRole('switch', { name: 'Ver como modo stream' });
    fireEvent.click(toggle);
    expect(useStreamView.getState().on).toBe(true);
    fireEvent.click(toggle);
    expect(useStreamView.getState().on).toBe(false);
    expect(store.getState().doc).toBe(before);
    expect(store.getState().undoStack).toHaveLength(0);
  });

  it('projeto sem marcas explica onde marcar', () => {
    render(<StreamModePanel store={makeStore({ assets: {}, scenes: {} })} />);
    expect(screen.getByText('Nada está marcado ainda.')).toBeInTheDocument();
    expect(screen.getByText(/No Asset Manager/)).toBeInTheDocument();
  });

  it('oferece tirar a marca de um passo que não aceita (sem citar o código da regra)', () => {
    const store = makeStore();
    render(<StreamModePanel store={store} />);
    expect(document.body.textContent).not.toMatch(/R023/);
    fireEvent.click(screen.getByRole('button', { name: /Tirar a marca de Esconder personagem/ }));
    const n5 = (store.getState().doc.scenes.s1!.nodes as { id: string; censor?: string }[]).find((n) => n.id === 'n5')!;
    expect(n5.censor).toBeUndefined();
    expect(screen.getByText('7 itens marcados.')).toBeInTheDocument();
  });
});

describe('editor de cenas com o modo stream (M7-02)', () => {
  it('aceite: o inspetor esconde a opção "Modo stream" nos passos que não a aceitam (R023)', () => {
    // O rótulo do campo vem do catálogo do editor de cenas, que esta tela testa em inglês.
    useI18n.setState({ locale: 'en' });
    const store = makeStore();
    const doc = store.getState().doc;
    const ctx = (nodeIds: string[]): EditorContext => ({ store, sceneId: 's1', nodeIds, nodeLabels: {}, characters: [], assets: [], sets: [], scenes: [], chapters: [], variables: [] });
    const nodes = doc.scenes.s1!.nodes as { id: string; type: string }[];
    const renderNode = (id: string) => {
      cleanup();
      render(
        <EditorCtx.Provider value={ctx(nodes.map((n) => n.id))}>
          <NodeInspector node={nodes.find((n) => n.id === id) as never} />
        </EditorCtx.Provider>,
      );
    };
    renderNode('n2');
    expect(screen.queryByLabelText('Stream mode')).not.toBeNull();
    for (const id of ['n4', 'n5', 'n6']) {
      renderNode(id);
      expect(screen.queryByLabelText('Stream mode')).toBeNull();
    }
    renderNode('n5');
    expect(document.body.textContent).toMatch(/mark the step that shows it/);
    useI18n.setState({ locale: 'pt-BR' });
  });

  it('com "Ver como modo stream", o roteiro mostra a versão censurada e esmaece o passo que não roda', () => {
    render(<SceneEditor store={makeStore()} />);
    expect(screen.getByText('Só sem censura')).toBeInTheDocument();
    expect(screen.getByText('Só com censura')).toBeInTheDocument();
    act(() => useStreamView.getState().setOn(true));
    expect(screen.getByText('Alice: Texto para todas as idades.')).toBeInTheDocument();
    expect(document.querySelector('[data-node="n2"] [data-stream-view="skipped"]')).not.toBeNull();
    expect(document.querySelector('[data-node="n3"] [data-stream-view="shown"]')).not.toBeNull();
    act(() => useStreamView.getState().setOn(false));
    expect(document.querySelector('[data-stream-view]')).toBeNull();
  });
});
