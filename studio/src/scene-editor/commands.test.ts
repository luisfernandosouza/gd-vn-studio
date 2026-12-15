// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createDocumentStore, VNError, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { addItem, addNode, connect, createScene, moveNode, removeNode, runCommand, setField, setPosition, setSceneField } from './commands';
import type { SceneNode } from './nodes';

function rig(nodes: SceneNode[]): { store: DocumentStore; nodes: () => SceneNode[] } {
  const doc = {
    project: {}, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, locales: {},
    scenes: { s: { id: 's', title: 'S', nodes } },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
  return { store, nodes: () => store.getState().doc.scenes.s!.nodes as SceneNode[] };
}
const ids = (n: SceneNode[]) => n.map((x) => x.id);
const run = <A,>(r: ReturnType<typeof rig>, c: Parameters<typeof runCommand<A>>[1], a: A) => runCommand(r.store, c, a);

describe('addNode', () => {
  it('insere depois do nó pedido, no fim sem afterId, e é um passo de undo', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }, { id: 'b', type: 'line', text: '' }]);
    run(r, addNode, { sceneId: 's', type: 'wait', id: 'w', afterId: 'a' });
    run(r, addNode, { sceneId: 's', type: 'end', id: 'z' });
    expect(ids(r.nodes())).toEqual(['a', 'w', 'b', 'z']);
    expect(r.nodes()[1]).toMatchObject({ type: 'wait', seconds: 1 });
    r.store.undo();
    r.store.undo();
    expect(ids(r.nodes())).toEqual(['a', 'b']);
  });

  it('entra no meio do fluxo quando o anterior tem next explícito', () => {
    const r = rig([{ id: 'a', type: 'line', text: '', next: 'c' }, { id: 'b', type: 'line', text: '' }, { id: 'c', type: 'end' }]);
    run(r, addNode, { sceneId: 's', type: 'line', id: 'n', afterId: 'a' });
    expect(r.nodes().find((n) => n.id === 'a')?.next).toBe('n');
    expect(r.nodes().find((n) => n.id === 'n')?.next).toBe('c');
  });
});

describe('addNode: Escolha, Desvio e Interação nascem válidos (F3.6)', () => {
  it('com itemId, a Escolha traz uma opção, a Interação uma área e o Desvio no meio da cena um caso que aponta para o passo seguinte (nenhum passo novo além dele)', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }, { id: 'b', type: 'end' }]);
    run(r, addNode, { sceneId: 's', type: 'choice', id: 'c', itemId: 'o1', afterId: 'a' });
    run(r, addNode, { sceneId: 's', type: 'interact', id: 'i', itemId: 'h1', afterId: 'a' });
    run(r, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1', afterId: 'a' });
    const byId = (id: string) => r.nodes().find((n) => n.id === id) as unknown as Record<string, { id: string }[]>;
    expect(byId('c').options).toEqual([{ id: 'o1', text: '' }]);
    expect(byId('i').hotspots?.[0]).toMatchObject({ id: 'h1', area: { rect: [0.4, 0.4, 0.2, 0.2] } });
    expect(byId('d').cases).toEqual([{ id: 'k1', conditions: [], goto: 'i' }]);
    expect(ids(r.nodes())).toEqual(['a', 'd', 'i', 'c', 'b']);
  });

  it('um Desvio no fim da cena cria junto um "Fim da cena" (um passo só de desfazer), também numa cena vazia', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }]);
    run(r, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1', companionId: 'f' });
    expect(ids(r.nodes())).toEqual(['a', 'd', 'f']);
    expect((r.nodes()[1] as unknown as { cases: { goto: string }[] }).cases[0]?.goto).toBe('f');
    expect(r.nodes()[2]).toMatchObject({ id: 'f', type: 'end' });
    r.store.undo();
    expect(ids(r.nodes())).toEqual(['a']);

    const empty = rig([]);
    run(empty, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1', companionId: 'f' });
    expect(ids(empty.nodes())).toEqual(['d', 'f']);
    expect((empty.nodes()[0] as unknown as { cases: { goto: string }[] }).cases[0]?.goto).toBe('f');
  });

  it('antes do "Fim da cena" final, o caso aponta para ele e nenhum passo novo é criado', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }, { id: 'e', type: 'end' }]);
    run(r, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1', beforeFinalEnd: true });
    expect(ids(r.nodes())).toEqual(['a', 'd', 'e']);
    expect((r.nodes()[1] as unknown as { cases: { goto: string }[] }).cases[0]?.goto).toBe('e');
    const only = rig([{ id: 'e', type: 'end' }]);
    run(only, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1', beforeFinalEnd: true });
    expect(ids(only.nodes())).toEqual(['d', 'e']);
  });

  it('um Desvio novo sem passo seguinte e sem o id do "Fim da cena" é recusado, em vez de apontar para si mesmo', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }]);
    expect(() => run(r, addNode, { sceneId: 's', type: 'branch', id: 'd', itemId: 'k1' })).toThrow(/Fim da cena/);
  });
});

describe('addNode antes do fim da cena', () => {
  it('"Adicionar passo" entra antes do "Fim da cena" que fecha a lista', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }, { id: 'e', type: 'end' }]);
    run(r, addNode, { sceneId: 's', type: 'wait', id: 'w', beforeFinalEnd: true });
    expect(ids(r.nodes())).toEqual(['a', 'w', 'e']);
  });

  it('com só o "Fim da cena", entra antes dele; sem fim, vai para o fim', () => {
    const r = rig([{ id: 'e', type: 'end' }]);
    run(r, addNode, { sceneId: 's', type: 'wait', id: 'w', beforeFinalEnd: true });
    expect(ids(r.nodes())).toEqual(['w', 'e']);
    const r2 = rig([{ id: 'a', type: 'line', text: '' }]);
    run(r2, addNode, { sceneId: 's', type: 'wait', id: 'w', beforeFinalEnd: true });
    expect(ids(r2.nodes())).toEqual(['a', 'w']);
  });
});

describe('removeNode', () => {
  it('redireciona goto, next e else para o nó seguinte e ajusta o start', () => {
    const r = rig([
      { id: 'a', type: 'line', text: '' },
      { id: 'b', type: 'line', text: '', next: 'd' },
      { id: 'c', type: 'branch', cases: [{ id: 'k', conditions: [], goto: 'b' }], else: 'b' },
      { id: 'd', type: 'end' },
    ]);
    run(r, removeNode, { sceneId: 's', nodeId: 'b' });
    const [a, c] = r.nodes();
    expect(ids(r.nodes())).toEqual(['a', 'c', 'd']);
    expect(a?.next).toBe('d'); // a seguia b pelo array; b ia para d
    expect(c).toMatchObject({ else: 'd' });
    expect((c?.cases as { goto: string }[])[0]?.goto).toBe('d');
    r.store.undo();
    expect(ids(r.nodes())).toEqual(['a', 'b', 'c', 'd']);
  });

  it('não deixa a cena sem nós nem apagar o destino de um desvio sem sucessor', () => {
    const one = rig([{ id: 'a', type: 'line', text: '' }]);
    expect(() => run(one, removeNode, { sceneId: 's', nodeId: 'a' })).toThrow(VNError);
    const r = rig([{ id: 'j', type: 'jump', goto: 'e' }, { id: 'e', type: 'end' }]);
    expect(() => run(r, removeNode, { sceneId: 's', nodeId: 'e' })).toThrow(/destino de um desvio/);
  });
});

describe('setField, setSceneField, addItem e moveNode', () => {
  it('edita campos, apaga com undefined e junta digitação num passo de undo', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }]);
    for (const text of ['O', 'Oi', 'Oi!']) runCommand(r.store, setField, { sceneId: 's', nodeId: 'a', path: '/text', value: text }, 'a/text');
    expect(r.nodes()[0]?.text).toBe('Oi!');
    expect(r.store.getState().undoStack).toHaveLength(1);
    run(r, setField, { sceneId: 's', nodeId: 'a', path: '/note', value: 'n' });
    run(r, setField, { sceneId: 's', nodeId: 'a', path: '/note', value: undefined });
    expect(r.nodes()[0]).not.toHaveProperty('note');
    run(r, setSceneField, { sceneId: 's', path: '/scheduling/priority', value: 1 });
    expect(r.store.getState().doc.scenes.s).toMatchObject({ scheduling: { priority: 1 } });
    run(r, setField, { sceneId: 's', nodeId: 'a', path: '/transition/kind', value: 'fade' });
    expect(r.nodes()[0]).toMatchObject({ transition: { kind: 'fade' } });
  });

  it('adiciona opções, move nós', () => {
    const r = rig([{ id: 'a', type: 'choice', options: [] }, { id: 'b', type: 'end' }]);
    run(r, addItem, { sceneId: 's', nodeId: 'a', list: 'options', item: { id: 'o', text: 'x' } });
    expect((r.nodes()[0]?.options as unknown[]).length).toBe(1);
    run(r, moveNode, { sceneId: 's', nodeId: 'b', toIndex: 0 });
    expect(ids(r.nodes())).toEqual(['b', 'a']);
  });
});

describe('connect', () => {
  const base = (): SceneNode[] => [
    { id: 'a', type: 'line', text: '' },
    { id: 'b', type: 'choice', options: [{ id: 'o', text: 'x' }] },
    { id: 'c', type: 'branch', cases: [{ id: 'k', conditions: [], goto: 'a' }] },
    { id: 'p', type: 'plugin', activity: 'x.y' },
    { id: 'e', type: 'end' },
  ];

  it('next para o seguinte do array não grava nada; para outro nó grava; null limpa', () => {
    const r = rig(base());
    run(r, connect, { sceneId: 's', nodeId: 'a', handle: 'next', target: 'b' });
    expect(r.nodes()[0]).not.toHaveProperty('next');
    run(r, connect, { sceneId: 's', nodeId: 'a', handle: 'next', target: 'e' });
    expect(r.nodes()[0]?.next).toBe('e');
    run(r, connect, { sceneId: 's', nodeId: 'a', handle: 'next', target: null });
    expect(r.nodes()[0]).not.toHaveProperty('next');
  });

  it('liga opção, caso, else e outcome de plugin', () => {
    const r = rig(base());
    run(r, connect, { sceneId: 's', nodeId: 'b', handle: 'option:o', target: 'e' });
    run(r, connect, { sceneId: 's', nodeId: 'c', handle: 'case:k', target: 'e' });
    run(r, connect, { sceneId: 's', nodeId: 'c', handle: 'else', target: 'b' });
    run(r, connect, { sceneId: 's', nodeId: 'p', handle: 'outcome:won', target: 'e' });
    run(r, connect, { sceneId: 's', nodeId: 'p', handle: 'on_error', target: 'a' });
    const n = r.nodes();
    expect((n[1]?.options as { goto: string }[])[0]?.goto).toBe('e');
    expect((n[2]?.cases as { goto: string }[])[0]?.goto).toBe('e');
    expect(n[2]?.else).toBe('b');
    expect(n[3]).toMatchObject({ on_result: { outcomes: { won: 'e' } }, on_error: 'a' });
    run(r, connect, { sceneId: 's', nodeId: 'b', handle: 'option:o', target: null });
    expect((r.nodes()[1]?.options as object[])[0]).not.toHaveProperty('goto');
  });

  it('recusa destino inexistente e caso sem destino', () => {
    const r = rig(base());
    expect(() => run(r, connect, { sceneId: 's', nodeId: 'a', handle: 'next', target: 'nada' })).toThrow(VNError);
    expect(() => run(r, connect, { sceneId: 's', nodeId: 'c', handle: 'case:k', target: null })).toThrow(VNError);
  });
});

describe('createScene e setPosition', () => {
  it('cria a cena com um nó e guarda a posição em editor', () => {
    const r = rig([{ id: 'a', type: 'line', text: '' }]);
    run(r, createScene, { id: 'n', chapter: null, title: 'Nova', firstNodeId: 'f' });
    expect(r.store.getState().doc.scenes.n).toMatchObject({ title: 'Nova', nodes: [{ id: 'f', type: 'line' }] });
    run(r, setPosition, { sceneId: 's', nodeId: 'a', x: 10.4, y: 20.6 });
    expect(r.nodes()[0]?.editor).toEqual({ x: 10, y: 21 });
  });
});
