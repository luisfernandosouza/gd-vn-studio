import type { Command, LogicalDocument, Operation } from '../document';
import { VNError } from '../document';
import { lab } from '../document/label';
import { uniqueName } from '../project-manager/ids';
import { sequence } from '../scene-editor/multi';
import { hotspotRect, layoutOf, positionFor, type Frame, type LayoutOptions, type Rect } from './layout';
import { freeName, groupMembers, groupNames, groupOf } from './layers';
import { addElement, deleteElement, elementsOf, findElement, setElementField, setScreenField, walkElements, type Json } from './model';

/**
 * Edição direta na tela (UI Spec §9): o que um gesto ou atalho muda, sempre como um passo de undo só. As contas de tela
 * viram campos do arquivo aqui; os componentes não conhecem fração nem pivô.
 */

/** Cinco casas: a posição cai a menos de 0,02 px do ponto escolhido numa base de 1920. */
const precise = (n: number): number => Number(Math.min(1, Math.max(0, n)).toFixed(5));
const pixels = (n: number): number => Math.max(0, Math.round(n));

export interface ElementChange {
  elementId: string;
  fields: Record<string, unknown>;
}

/** Ids da seleção que existem na tela, sem os que já vão junto com um grupo escolhido, na ordem da tela. */
export function topSelection(screen: Json, ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  const out: string[] = [];
  const covered = new Set<string>();
  walkElements(screen, ({ element, parent }) => {
    const id = String(element.id);
    if (parent && covered.has(String(parent.id))) covered.add(id);
    else if (chosen.has(id)) {
      covered.add(id);
      out.push(id);
    }
  });
  return out;
}

/** Camada de cenário sem posição: cobre a janela toda. */
export const isCover = (e: Json): boolean => e.type === 'layer' && !Array.isArray(e.position);
/** O item pode ser arrastado: área presa a uma camada e camada que cobre a tela não têm posição própria. */
export const isMovable = (e: Json): boolean => !isCover(e) && (e.type !== 'hotspot' || Array.isArray((e.area as Json | undefined)?.rect) || Array.isArray((e.area as Json | undefined)?.polygon));
/** O item pode mudar de tamanho: área em polígono só se move. */
export const isResizable = (e: Json): boolean => !isCover(e) && (e.type !== 'hotspot' || Array.isArray((e.area as Json | undefined)?.rect));

/** Campos que põem um item da raiz com o canto em `x`, `y` da área visível. */
export function moveFields(e: Json, rect: Rect, frame: Frame): Record<string, unknown> {
  if (e.type !== 'hotspot') return { position: positionFor(e, rect, frame).map(precise) };
  const area = e.area as Json;
  const old = hotspotRect(e, frame);
  if (!old) return {};
  const fx = (rect.x - frame.origin[0]) / frame.base[0];
  const fy = (rect.y - frame.origin[1]) / frame.base[1];
  if (Array.isArray(area.rect)) {
    const [, , w = 0, h = 0] = area.rect as number[];
    return { area: { ...area, rect: [precise(Math.min(fx, 1 - w)), precise(Math.min(fy, 1 - h)), w, h] } };
  }
  const dx = (rect.x - old.x) / frame.base[0];
  const dy = (rect.y - old.y) / frame.base[1];
  return { area: { ...area, polygon: (area.polygon as [number, number][]).map(([x, y]) => [precise(x + dx), precise(y + dy)]) } };
}

/** Campos que levam o item do retângulo `from` ao `rect`; dentro de lista só o tamanho vale, e camada de cenário muda de escala. */
export function resizeFields(e: Json, rect: Rect, frame: Frame, inGroup: boolean, from: Rect): Record<string, unknown> {
  if (e.type === 'layer') return { scale: Number(Math.min(10, Math.max(0.001, (Number(e.scale ?? 1) * rect.w) / from.w)).toFixed(4)), position: positionFor(e, rect, frame).map(precise) };
  if (e.type === 'hotspot') {
    const [ox, oy] = frame.origin;
    const [bw, bh] = frame.base;
    const x = precise((rect.x - ox) / bw);
    const y = precise((rect.y - oy) / bh);
    return { area: { ...(e.area as Json), rect: [x, y, Math.min(precise(rect.w / bw), precise(1 - x)), Math.min(precise(rect.h / bh), precise(1 - y))] } };
  }
  const size = [pixels(rect.w), pixels(rect.h)];
  return inGroup ? { size } : { size, position: positionFor({ ...e, size }, rect, frame).map(precise) };
}

/** Tamanho que o item teria sozinho na tela, e o menor que o jogo aceita para ele. */
export function naturalSize(doc: LogicalDocument, e: Json, frame: Frame, options: LayoutOptions): [number, number] {
  const r = layoutOf(doc, { elements: [e] }, frame, options).rects.get(String(e.id));
  return r ? [r.w, r.h] : [0, 0];
}
export function minimumSize(doc: LogicalDocument, e: Json, width: number, frame: Frame, options: LayoutOptions): [number, number] {
  if (e.type === 'hotspot' || e.type === 'layer') return [8, 8];
  const [w] = naturalSize(doc, { ...e, size: [1, 1] }, frame, options);
  const min = Math.max(8, Math.ceil(w));
  const [, h] = naturalSize(doc, { ...e, size: [Math.max(min, width), 1] }, frame, options);
  return [min, Math.max(8, Math.ceil(h))];
}

const name = (ids: readonly string[]): string => (ids.length === 1 ? ids[0]! : String(ids.length));

/** Troca o fundo da tela: um cenário ou uma imagem, nunca os dois. */
export const setBackground: Command<{ screenId: string; set?: string; image?: string }> = {
  id: 'menu.screen.background',
  label: (a) => lab('m_background', { id: a.set ?? a.image ?? '', screen: a.screenId }),
  build: (doc, { screenId, set, image }) =>
    sequence(doc, [['background', image], ['set', set]] as const, (cur, [field, value]) => (cur.ui[screenId]?.[field] === value ? [] : setScreenField.build(cur, { screenId, field, value }))),
};

/** Grava campos de um ou de vários itens num passo só (mover, redimensionar, alinhar). */
export const changeElements: Command<{ screenId: string; changes: ElementChange[]; resize?: boolean }> = {
  id: 'menu.elements.change',
  label: (a) => {
    const ids = a.changes.map((c) => c.elementId);
    return ids.length === 1 ? lab(a.resize ? 'm_element_resize' : 'm_element_move', { id: ids[0]! }) : lab('m_elements_move', { count: ids.length });
  },
  build: (doc, { screenId, changes }) =>
    sequence(
      doc,
      changes.flatMap(({ elementId, fields }) => Object.entries(fields).map(([field, value]) => ({ elementId, field, value }))),
      (cur, c) => (same(findElement(cur.ui[screenId] ?? {}, c.elementId)?.element[c.field], c.value) ? [] : setElementField.build(cur, { screenId, ...c })),
    ),
};
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export const deleteElements: Command<{ screenId: string; elementIds: string[] }> = {
  id: 'menu.elements.delete',
  label: (a) => (a.elementIds.length === 1 ? lab('m_element_delete', { id: a.elementIds[0]! }) : lab('m_elements_delete', { count: a.elementIds.length })),
  build: (doc, { screenId, elementIds }) => sequence(doc, topSelection(doc.ui[screenId] ?? {}, elementIds), (cur, elementId) => deleteElement.build(cur, { screenId, elementId })),
};

export interface Insertion {
  element: Json;
  parentId?: string;
  /** Lugar na lista, contado depois das inserções anteriores; sem ele, no fim. */
  index?: number;
}

/** Põe itens já prontos (ids livres) na raiz ou em grupos: colar e duplicar. */
export const insertElements: Command<{ screenId: string; items: Insertion[]; duplicate?: boolean }> = {
  id: 'menu.elements.insert',
  label: (a) => lab(a.duplicate ? 'm_element_duplicate' : 'm_elements_paste', { id: name(a.items.map((i) => String(i.element.id))) }),
  build: (doc, { screenId, items }) => sequence(doc, items, (cur, item) => addElement.build(cur, { screenId, ...item })),
};

/**
 * Leva itens para um lugar da lista de um grupo, ou para a raiz com posição própria (`fields`). `index` conta a lista de
 * destino como está agora; os itens que saem de antes dele são descontados.
 */
export const transferElements: Command<{ screenId: string; elementIds: string[]; parentId: string | null; index?: number; fields?: Record<string, Record<string, unknown>> }> = {
  id: 'menu.elements.transfer',
  label: (a) => lab('m_element_reorder', { id: name(a.elementIds) }),
  build(doc, { screenId, elementIds, parentId, index, fields }) {
    const screen = doc.ui[screenId];
    if (!screen) throw new VNError('NOT_FOUND', `/ui/${screenId}: tela não existe.`);
    const ids = topSelection(screen, elementIds);
    const refs = ids.map((id) => findElement(screen, id)!);
    const target = parentId === null ? null : findElement(screen, parentId);
    if (parentId !== null && target?.element.type !== 'container') throw new VNError('VALIDATION_FAILED', 'Só um grupo (container) recebe elementos dentro dele.');
    if (parentId !== null && refs.some((r) => findElement({ elements: [r.element] }, parentId))) throw new VNError('VALIDATION_FAILED', 'Um grupo não entra nele mesmo.');
    const list = ((target ? target.element.children : screen.elements) ?? []) as Json[];
    const at = Math.min(index ?? list.length, list.length);
    const before = refs.filter((r) => list.includes(r.element) && list.indexOf(r.element) < at).length;
    const start = at - before;
    if (refs.every((r, i) => list.indexOf(r.element) === start + i) && !fields) return [];
    const removed: Operation[] = sequence(doc, ids, (cur, elementId) => deleteElement.build(cur, { screenId, elementId }));
    const inserted = refs.map((r, i) => ({ element: { ...(target ? withoutGroup(r.element) : structuredClone(r.element)), ...(fields?.[ids[i]!] ?? {}) }, index: start + i }));
    return sequence(doc, [null, ...inserted], (cur, item) => (item ? addElement.build(cur, { screenId, parentId: parentId ?? undefined, ...item }) : removed));
  },
};

/** Quem entra numa lista deixa o grupo livre: quem organiza é a lista. */
function withoutGroup(e: Json): Json {
  const { editor, ...rest } = structuredClone(e);
  const data = { ...(editor as Json | undefined) };
  delete data.group;
  return Object.keys(data).length ? { ...rest, editor: data } : rest;
}

/** Cópias com ids livres na tela de destino; ligações entre os copiados (foco e alvo de ações) acompanham os ids novos. */
export function cloneElements(screen: Json, elements: readonly Json[]): Json[] {
  const taken = elementsOf(screen).map((e) => String(e.id));
  const remap = new Map<string, string>();
  for (const e of elements)
    walkElements({ id: '', elements: [e] }, ({ element }) => {
      const old = String(element.id);
      const id = taken.includes(old) ? uniqueName(old, taken) : old;
      taken.push(id);
      remap.set(old, id);
    });
  const walk = (value: unknown, key: string, owner: string): unknown => {
    if (Array.isArray(value)) return value.map((v) => walk(v, key, owner));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k, key)]));
    const refers = (key === 'id' && (owner === '' || owner === 'children')) || key === 'target' || owner === 'focus';
    return refers && typeof value === 'string' ? (remap.get(value) ?? value) : value;
  };
  const known = new Set(taken);
  // a cópia de um grupo livre inteiro é outro grupo; a de parte dele continua no mesmo
  const groups = new Map<string, string>();
  for (const g of groupNames({ elements })) {
    const size = groupMembers(screen, g).length;
    if (size > 0 && elements.filter((e) => groupOf(e) === g).length >= size) groups.set(g, freeName(g, [...groupNames(screen), ...groups.values()]));
  }
  return elements.map((e) => {
    const copy = walk(structuredClone(e), '', '') as Json;
    const group = groups.get(groupOf(e) ?? '');
    if (group) copy.editor = { ...(copy.editor as Json), group };
    walkElements({ id: '', elements: [copy] }, ({ element }) => {
      // vizinho de foco que ficou na outra tela não existe nesta
      const focus = Object.entries((element.focus ?? {}) as Record<string, string>).filter(([, id]) => known.has(id));
      if (focus.length) element.focus = Object.fromEntries(focus);
      else delete element.focus;
    });
    return copy;
  });
}

/** Área que um grupo vazio ocupa na edição: no jogo ele não tem tamanho, mas aqui precisa receber itens. */
export const EMPTY_GROUP: [number, number] = [240, 64];
export const editRect = (e: Json, r: Rect): Rect => (e.type === 'container' && !((e.children ?? []) as Json[]).length && r.w < EMPTY_GROUP[0] && r.h < EMPTY_GROUP[1] ? { x: r.x + (r.w - EMPTY_GROUP[0]) / 2, y: r.y + (r.h - EMPTY_GROUP[1]) / 2, w: EMPTY_GROUP[0], h: EMPTY_GROUP[1] } : r);

export interface DropSlot {
  parentId: string;
  index: number;
  /** Traço que mostra onde o item vai entrar. */
  line: Rect;
}

const LINE = 6;

/** Lugar da lista de um grupo mais perto do ponteiro. Os itens em `moving` continuam contando na ordem, mas não atraem. */
export function dropSlot(group: Json, rects: ReadonlyMap<string, Rect>, moving: ReadonlySet<string>, x: number, y: number): DropSlot | null {
  const own = rects.get(String(group.id));
  if (!own) return null;
  const box = editRect(group, own);
  const children = (group.children ?? []) as Json[];
  const kids = children.map((e, index) => ({ index, moving: moving.has(String(e.id)), r: rects.get(String(e.id)) })).filter((k): k is { index: number; moving: boolean; r: Rect } => k.r !== undefined && !k.moving);
  const gap = Number(group.spacing ?? 8);
  const parentId = String(group.id);
  if (!kids.length) return { parentId, index: children.length, line: { x: box.x, y: box.y, w: box.w, h: box.h } };
  const row = group.layout === 'row';
  if (group.layout === 'grid') {
    // na grade, o item mais próximo manda: antes ou depois dele conforme o lado
    const near = kids.reduce((a, b) => (distance(a.r, x, y) <= distance(b.r, x, y) ? a : b));
    const after = x > near.r.x + near.r.w / 2;
    return { parentId, index: near.index + (after ? 1 : 0), line: { x: after ? near.r.x + near.r.w + gap / 2 - LINE / 2 : near.r.x - gap / 2 - LINE / 2, y: near.r.y, w: LINE, h: near.r.h } };
  }
  const next = kids.findIndex(({ r }) => (row ? x < r.x + r.w / 2 : y < r.y + r.h / 2));
  const last = kids[kids.length - 1]!;
  const at = next < 0 ? null : kids[next]!;
  const edge = at ? (row ? at.r.x : at.r.y) - gap / 2 : (row ? last.r.x + last.r.w : last.r.y + last.r.h) + gap / 2;
  return { parentId, index: at ? at.index : last.index + 1, line: row ? { x: edge - LINE / 2, y: box.y, w: LINE, h: box.h } : { x: box.x, y: edge - LINE / 2, w: box.w, h: LINE } };
}

const distance = (r: Rect, x: number, y: number): number => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.w), Math.max(r.y - y, 0, y - r.y - r.h));
