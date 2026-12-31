import { describe, expect, it } from 'vitest';
import { applyPatch, withTests, type LogicalDocument, type Operation } from '../document';
import { cloneElements } from './edit';
import { drawOrder, freeName, groupElements, layerDrop, layerRows, orderElements, setEditorData, stepPlace, wholeGroups, writeEditor, type LayerPlace } from './layers';
import { findElement, type Json } from './model';

const item = (id: string, extra: Json = {}): Json => ({ id, type: 'label', text: id, ...extra });
const makeDoc = (elements: Json[]): LogicalDocument => ({ project: {}, ui: { t: { id: 't', elements } }, sets: {}, theme: {}, assets: {}, locales: {} }) as unknown as LogicalDocument;
const apply = (doc: LogicalDocument, ops: Operation[]): LogicalDocument => applyPatch(doc, withTests(doc, ops)).doc as LogicalDocument;
const root = (doc: LogicalDocument): Json[] => doc.ui.t!.elements as Json[];
/** Da frente para o fundo, como no painel. */
const front = (doc: LogicalDocument): string => drawOrder(root(doc)).map((e) => e.id).reverse().join('');
const order = (doc: LogicalDocument, elementIds: string[], to: LayerPlace | null): LogicalDocument => {
  if (!to || to.parentId !== null) throw new Error('lugar errado');
  return apply(doc, orderElements.build(doc, { screenId: 't', elementIds, below: to.below, group: to.group }));
};

const plain = (): LogicalDocument => makeDoc([item('a'), item('b'), item('c'), item('d')]);
const grouped = (): LogicalDocument => makeDoc([item('a'), item('b', { editor: { group: 'G' } }), item('c', { editor: { group: 'G' } }), item('d')]);
const listed = (): LogicalDocument => makeDoc([item('a'), { id: 'l', type: 'container', children: [item('x'), item('y')] }, { id: 'h', type: 'hotspot', area: {} }]);

describe('ordem de desenho', () => {
  it('soltar antes, depois ou no fundo dá a ordem que a linha mostrou', () => {
    for (const from of ['a', 'b', 'c', 'd'])
      for (const side of ['before', 'after'] as const)
        for (let at = 0; at < 4; at++) {
          const doc = plain();
          const rows = layerRows(doc.ui.t!, new Set());
          const target = rows[at]!.id;
          const got = front(order(doc, [from], layerDrop(doc.ui.t!, rows, at, side, [from])));
          const want = [...'dcba'].filter((x) => x !== from);
          if (target === from) expect(got).toBe('dcba');
          else {
            want.splice(want.indexOf(target) + (side === 'after' ? 1 : 0), 0, from);
            expect(got).toBe(want.join(''));
          }
        }
  });

  it('com profundidades diferentes, só muda o z do item levado, e só o necessário', () => {
    const doc = makeDoc([item('a', { z: 5 }), item('b'), item('c', { z: 9 })]);
    expect(front(doc)).toBe('cab');
    const up = order(doc, ['b'], { parentId: null, below: 'a', group: null });
    expect(front(up)).toBe('cba');
    expect(findElement(up.ui.t!, 'b')!.element.z).toBe(5);
    expect(findElement(up.ui.t!, 'a')!.element.z).toBe(5);
    expect(findElement(up.ui.t!, 'c')!.element.z).toBe(9);
    const down = order(doc, ['c'], { parentId: null, below: null, group: null });
    expect(front(down)).toBe('abc');
    expect('z' in findElement(down.ui.t!, 'c')!.element).toBe(false);
  });

  it('soltar no mesmo lugar não cria passo de undo', () => {
    const doc = plain();
    expect(orderElements.build(doc, { screenId: 't', elementIds: ['b'], below: 'a', group: null })).toEqual([]);
  });

  it('um passo para a frente pula o grupo inteiro, e o item do grupo não sai dele', () => {
    const doc = grouped();
    expect(front(order(doc, ['a'], stepPlace(doc.ui.t!, ['a'], 1)))).toBe('dacb');
    expect(front(order(doc, ['d'], stepPlace(doc.ui.t!, ['d'], -1)))).toBe('cbda');
    const swapped = order(doc, ['b'], stepPlace(doc.ui.t!, ['b'], 1));
    expect(front(swapped)).toBe('dbca');
    expect(stepPlace(doc.ui.t!, ['c'], 1)).toBeNull();
    const all = stepPlace(doc.ui.t!, ['b', 'c'], 1);
    expect(all).toMatchObject({ below: 'd' });
    expect(stepPlace(doc.ui.t!, ['d'], 1)).toBeNull();
  });
});

describe('listas e grupos no painel', () => {
  it('numa lista vale a ordem da tela, e a área clicável não entra nela', () => {
    const doc = listed();
    const rows = layerRows(doc.ui.t!, new Set());
    expect(rows.map((r) => r.id)).toEqual(['h', 'l', 'x', 'y', 'a']);
    expect(layerDrop(doc.ui.t!, rows, 2, 'after', ['a'])).toEqual({ parentId: 'l', index: 1 });
    expect(layerDrop(doc.ui.t!, rows, 1, 'inside', ['a'])).toEqual({ parentId: 'l', index: 2 });
    expect(layerDrop(doc.ui.t!, rows, 1, 'after', ['a'])).toEqual({ parentId: 'l', index: 0 });
    expect(layerDrop(doc.ui.t!, rows, 1, 'inside', ['h'])).toBeNull();
    expect(layerDrop(doc.ui.t!, rows, 2, 'before', ['l'])).toBeNull();
    expect(layerDrop(doc.ui.t!, rows, 0, 'before', ['x'])).toEqual({ parentId: null, below: 'h', group: null });
  });

  it('agrupar junta os itens na altura do mais da frente, sem tirar ninguém do lugar na tela', () => {
    const doc = plain();
    const next = apply(doc, groupElements.build(doc, { screenId: 't', elementIds: ['a', 'c'], name: 'G' }));
    expect(front(next)).toBe('dcab');
    expect(layerRows(next.ui.t!, new Set()).map((r) => `${r.kind}:${r.id}`)).toEqual(['item:d', 'group:G', 'item:c', 'item:a', 'item:b']);
    expect(wholeGroups(next.ui.t!, ['a']).sort()).toEqual(['a', 'c']);
    expect(() => groupElements.build(doc, { screenId: 't', elementIds: ['a'], name: 'G' })).toThrow();
  });

  it('arrastar para dentro do grupo entra nele, e para fora sai', () => {
    const doc = grouped();
    const rows = layerRows(doc.ui.t!, new Set());
    expect(rows.map((r) => r.id)).toEqual(['d', 'G', 'c', 'b', 'a']);
    const inside = order(doc, ['a'], layerDrop(doc.ui.t!, rows, 2, 'after', ['a']));
    expect(front(inside)).toBe('dcab');
    expect(findElement(inside.ui.t!, 'a')!.element.editor).toEqual({ group: 'G' });
    const out = order(doc, ['b'], layerDrop(doc.ui.t!, rows, 0, 'before', ['b']));
    expect(front(out)).toBe('bdca');
    expect('editor' in findElement(out.ui.t!, 'b')!.element).toBe(false);
  });

  it('o cadeado da lista vale para os itens dela', () => {
    const doc = listed();
    const next = apply(doc, setEditorData.build(doc, { screenId: 't', elementIds: ['l'], data: { locked: true }, label: 'x' as never }));
    const x = layerRows(next.ui.t!, new Set()).find((r) => r.id === 'x')!;
    expect(x.locked).toBe(false);
    expect(x.inherited).toEqual({ locked: true, hidden: false });
  });

  it('guarda o que este Studio não conhece em `editor` e tira o campo quando fica vazio', () => {
    expect(writeEditor('/p', { editor: { futuro: 1, name: 'a' } }, { name: undefined })).toEqual([{ op: 'replace', path: '/p/editor', value: { futuro: 1 } }]);
    expect(writeEditor('/p', { editor: { locked: true } }, { locked: undefined })).toEqual([{ op: 'remove', path: '/p/editor' }]);
    expect(writeEditor('/p', {}, { locked: undefined })).toEqual([]);
  });

  it('a cópia de um grupo inteiro é outro grupo; a de um item só fica no mesmo', () => {
    const doc = grouped();
    const both = cloneElements(doc.ui.t!, ['b', 'c'].map((id) => findElement(doc.ui.t!, id)!.element));
    const names = both.map((e) => (e.editor as Json | undefined)?.group);
    expect(names[0]).toBe(names[1]);
    expect(names[0]).not.toBe('G');
    expect(freeName('G', ['G', 'G 2'])).toBe('G 3');
  });
});
