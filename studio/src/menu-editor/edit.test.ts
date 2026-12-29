import { describe, expect, it } from 'vitest';
import { applyPatch, withTests, type LogicalDocument, type Operation } from '../document';
import { changeElements, cloneElements, deleteElements, dropSlot, insertElements, minimumSize, moveFields, resizeFields, topSelection, transferElements } from './edit';
import { dragSource, dragTo, dropFields, type DragContext } from './gesture';
import { baseFrame, frameFor, layoutScreen } from './layout';
import { findElement, type Json } from './model';
import { HANDLES, NO_SNAP, resizeRect, snapLines, snapMove } from './snap';

const button = (id: string, extra: Json = {}): Json => ({ id, type: 'button', text: id, actions: [], ...extra });
const makeDoc = (elements: Json[]): LogicalDocument =>
  ({ project: { settings: { resolution: [1920, 1080] } }, ui: { t: { id: 't', kind: 'custom', elements }, u: { id: 'u', kind: 'custom', elements: [button('a')] } }, sets: {}, theme: {}, assets: {}, locales: {} }) as unknown as LogicalDocument;
const apply = (doc: LogicalDocument, ops: Operation[]): LogicalDocument => applyPatch(doc, withTests(doc, ops)).doc as LogicalDocument;
const ids = (doc: LogicalDocument, parent?: string): string[] => ((parent ? findElement(doc.ui.t!, parent)!.element.children : doc.ui.t!.elements) as Json[]).map((e) => String(e.id));

const sample = (): LogicalDocument =>
  makeDoc([
    { id: 'menu', type: 'container', layout: 'column', spacing: 10, position: [0.3, 0.5], children: [button('a'), button('b'), button('c', { focus: { up: 'b', down: 'x' } })] },
    button('x', { position: [0.8, 0.5] }),
    { id: 'spot', type: 'hotspot', area: { rect: [0.1, 0.1, 0.2, 0.2] }, actions: [{ do: 'hide', target: 'x' }] },
    { id: 'poly', type: 'hotspot', area: { polygon: [[0.5, 0.5], [0.6, 0.5], [0.6, 0.7]] }, actions: [] },
  ]);
const context = (doc: LogicalDocument): DragContext => {
  const frame = baseFrame(doc);
  return { doc, screen: doc.ui.t!, frame, options: {}, fixed: new Set(), rects: layoutScreen(doc, doc.ui.t!, frame) };
};

describe('seleção', () => {
  it('um item dentro de um grupo escolhido vai junto com ele', () => {
    expect(topSelection(sample().ui.t!, ['x', 'b', 'menu', 'sumiu'])).toEqual(['menu', 'x']);
  });
});

describe('mover e redimensionar', () => {
  it('o item termina no ponto escolhido, em qualquer proporção e âncora', () => {
    for (const anchor of ['stretch', 'edge'])
      for (const aspect of ['16:9', '21:9', '4:3'] as const) {
        // com `edge`, o meio que sobra numa tela mais alta não tem posição no formato: o teste fica perto da borda
        const doc = makeDoc([button('x', { position: [0.8, 0.2], pivot: [1, 0], anchor })]);
        const frame = frameFor(doc, aspect);
        const r = layoutScreen(doc, doc.ui.t!, frame).get('x')!;
        const to = { ...r, x: r.x - 100, y: r.y + 37 };
        const next = apply(doc, changeElements.build(doc, { screenId: 't', changes: [{ elementId: 'x', fields: moveFields(findElement(doc.ui.t!, 'x')!.element, to, frame) }] }));
        const got = layoutScreen(next, next.ui.t!, frame).get('x')!;
        expect(Math.abs(got.x - to.x)).toBeLessThan(0.05);
        expect(Math.abs(got.y - to.y)).toBeLessThan(0.05);
      }
  });

  it('puxar cada alça deixa o lado oposto parado e grava o tamanho pedido', () => {
    const doc = sample();
    const { frame, rects, screen } = context(doc);
    const from = rects.get('x')!;
    const el = findElement(screen, 'x')!.element;
    for (const h of HANDLES) {
      const { rect } = resizeRect(from, h, h.x * 80, h.y * 40, { ...NO_SNAP, min: minimumSize(doc, el, from.w, frame, {}), keepRatio: false });
      const next = apply(doc, changeElements.build(doc, { screenId: 't', changes: [{ elementId: 'x', fields: resizeFields(el, rect, frame, false, from) }], resize: true }));
      const got = layoutScreen(next, next.ui.t!, frame).get('x')!;
      expect(got.w).toBeCloseTo(from.w + Math.abs(h.x) * 80, -0.5);
      if (h.x >= 0) expect(Math.abs(got.x - from.x)).toBeLessThan(1);
      if (h.x <= 0) expect(Math.abs(got.x + got.w - from.x - from.w)).toBeLessThan(1);
      if (h.y >= 0) expect(Math.abs(got.y - from.y)).toBeLessThan(1);
      if (h.y <= 0) expect(Math.abs(got.y + got.h - from.y - from.h)).toBeLessThan(1);
    }
  });

  it('não fica menor que o conteúdo, como no jogo, e a imagem mantém a proporção', () => {
    const doc = sample();
    const { frame, rects, screen } = context(doc);
    const from = rects.get('x')!;
    const min = minimumSize(doc, findElement(screen, 'x')!.element, from.w, frame, {});
    const east = HANDLES.find((h) => h.id === 'e')!;
    expect(resizeRect(from, east, -5000, 0, { ...NO_SNAP, min, keepRatio: false }).rect.w).toBe(min[0]);
    const corner = HANDLES.find((h) => h.id === 'se')!;
    const { rect } = resizeRect({ x: 0, y: 0, w: 200, h: 100 }, corner, 100, 0, { ...NO_SNAP, min: [8, 8], keepRatio: true });
    expect(rect).toEqual({ x: 0, y: 0, w: 300, h: 150 });
  });

  it('área clicável: retângulo muda de lugar e de tamanho, polígono muda de lugar', () => {
    const doc = sample();
    const { frame, rects, screen } = context(doc);
    const spot = findElement(screen, 'spot')!.element;
    const r = rects.get('spot')!;
    expect(moveFields(spot, { ...r, x: r.x + 192, y: r.y + 108 }, frame)).toEqual({ area: { rect: [0.2, 0.2, 0.2, 0.2] } });
    expect(resizeFields(spot, { ...r, w: 192, h: 540 }, frame, false, r)).toEqual({ area: { rect: [0.1, 0.1, 0.1, 0.5] } });
    const poly = findElement(screen, 'poly')!.element;
    const p = rects.get('poly')!;
    expect(moveFields(poly, { ...p, x: p.x + 192 }, frame)).toEqual({ area: { polygon: [[0.6, 0.5], [0.7, 0.5], [0.7, 0.7]] } });
  });
});

describe('encaixe', () => {
  it('prefere a linha próxima, com a guia, senão a grade', () => {
    const lines = snapLines({ width: 1920, height: 1080, base: [1920, 1080], origin: [0, 0] }, [{ x: 300, y: 500, w: 100, h: 50 }], false);
    const near = snapMove({ x: 303, y: 213, w: 60, h: 21 }, { lines, distance: 6, grid: true });
    expect(near.rect.x).toBe(300);
    expect(near.rect.y).toBe(216);
    expect(near.guides).toEqual([{ axis: 'x', at: 300 }]);
    // pelo centro da tela
    expect(snapMove({ x: 858, y: 0, w: 200, h: 20 }, { lines, distance: 6, grid: false }).rect.x).toBe(860);
    expect(snapMove({ x: 303.3, y: 213, w: 60, h: 21 }, NO_SNAP).rect).toEqual({ x: 303.3, y: 213, w: 60, h: 21 });
  });
});

describe('listas', () => {
  it('reordena, entra e sai do grupo num passo só', () => {
    const doc = sample();
    const reordered = apply(doc, transferElements.build(doc, { screenId: 't', elementIds: ['a'], parentId: 'menu', index: 3 }));
    expect(ids(reordered, 'menu')).toEqual(['b', 'c', 'a']);
    const two = apply(doc, transferElements.build(doc, { screenId: 't', elementIds: ['a', 'x'], parentId: 'menu', index: 2 }));
    expect(ids(two, 'menu')).toEqual(['b', 'a', 'x', 'c']);
    expect(ids(two)).toEqual(['menu', 'spot', 'poly']);
    const out = apply(doc, transferElements.build(doc, { screenId: 't', elementIds: ['b'], parentId: null, fields: { b: { position: [0.5, 0.2] } } }));
    expect(ids(out, 'menu')).toEqual(['a', 'c']);
    expect(findElement(out.ui.t!, 'b')).toMatchObject({ parent: null, element: { position: [0.5, 0.2] } });
    // soltar no mesmo lugar não cria passo de undo
    expect(transferElements.build(doc, { screenId: 't', elementIds: ['b'], parentId: 'menu', index: 1 })).toEqual([]);
    expect(transferElements.build(doc, { screenId: 't', elementIds: ['b'], parentId: 'menu', index: 2 })).toEqual([]);
    expect(() => transferElements.build(doc, { screenId: 't', elementIds: ['menu'], parentId: 'menu', index: 0 })).toThrow();
  });

  it('o ponteiro escolhe o lugar na lista', () => {
    const doc = sample();
    const { rects, screen } = context(doc);
    const menu = findElement(screen, 'menu')!.element;
    const b = rects.get('b')!;
    const c = rects.get('c')!;
    expect(dropSlot(menu, rects, new Set(['a']), b.x, b.y + b.h - 1)).toMatchObject({ parentId: 'menu', index: 2 });
    expect(dropSlot(menu, rects, new Set(['a']), b.x, b.y)).toMatchObject({ index: 1 });
    expect(dropSlot(menu, rects, new Set(['a']), c.x, c.y + c.h)).toMatchObject({ index: 3 });
  });

  it('arrastar para fora do grupo solta no lugar do ponteiro; por cima, mostra onde entra', () => {
    const doc = sample();
    const ctx = context(doc);
    const a = ctx.rects.get('a')!;
    const c = ctx.rects.get('c')!;
    const source = dragSource(ctx, ['a'])!;
    expect(dragTo(ctx, source, [c.x + 5, c.y + c.h - 1], 0, 100, NO_SNAP, false).slot).toMatchObject({ parentId: 'menu', index: 3 });
    const far = dragTo(ctx, source, [a.x + 700, a.y], 700, 0, NO_SNAP, false);
    expect(far.slot).toBeNull();
    const [change] = dropFields(ctx, source, far.dx, far.dy);
    const next = apply(doc, transferElements.build(doc, { screenId: 't', elementIds: ['a'], parentId: null, fields: { a: change!.fields } }));
    const got = layoutScreen(next, next.ui.t!, ctx.frame).get('a')!;
    expect(got.x + got.w / 2).toBeCloseTo(a.x + a.w / 2 + 700, 0);
    // item solto por cima do grupo entra; com Ctrl (free) não
    const x = dragSource(ctx, ['x'])!;
    expect(dragTo(ctx, x, [a.x + 5, a.y], -900, 0, NO_SNAP, false).slot).toMatchObject({ parentId: 'menu', index: 0 });
    expect(dragTo(ctx, x, [a.x + 5, a.y], -900, 0, NO_SNAP, true).slot).toBeNull();
    // área clicável nunca entra em grupo
    expect(dragTo(ctx, dragSource(ctx, ['spot'])!, [a.x + 5, a.y], 0, 0, NO_SNAP, false).slot).toBeNull();
  });
});

describe('copiar, colar e excluir', () => {
  it('cópias ganham nomes livres e as ligações entre elas acompanham', () => {
    const doc = sample();
    const [menu, spot] = cloneElements(doc.ui.t!, [findElement(doc.ui.t!, 'menu')!.element, findElement(doc.ui.t!, 'spot')!.element]);
    const names = (menu!.children as Json[]).map((e) => e.id);
    expect(new Set([...names, 'a', 'b', 'c']).size).toBe(6);
    // `b` foi copiado junto; `x` não, e continua valendo na mesma tela
    expect((menu!.children as Json[])[2]!.focus).toEqual({ up: names[1], down: 'x' });
    expect((spot!.actions as Json[])[0]!.target).toBe('x');
    // noutra tela, o vizinho que não existe sai
    const [c] = cloneElements(doc.ui.u!, [findElement(doc.ui.t!, 'c')!.element]);
    expect(c!.id).toBe('c');
    expect(c!.focus).toBeUndefined();
    const pasted = apply(doc, insertElements.build(doc, { screenId: 't', items: [{ element: menu! }, { element: spot! }] }));
    expect(ids(pasted)).toHaveLength(6);
  });

  it('exclui vários, com o grupo levando os filhos', () => {
    const doc = sample();
    expect(ids(apply(doc, deleteElements.build(doc, { screenId: 't', elementIds: ['a', 'menu', 'x'] })))).toEqual(['spot', 'poly']);
  });
});
