import type { Command, Label, LogicalDocument } from '../document';
import { sequence } from '../scene-editor/multi';
import { cloneElements, deleteElements, insertElements, naturalSize, topSelection, transferElements, type Insertion } from './edit';
import { baseFrame, positionFor, type LayoutOptions, type Rect } from './layout';
import { editorOf, freeName, groupElements, groupMembers, groupNames, markedIds, orderElements, setEditorData, sharedGroup, stepPlace, type EditorData, type LayerPlace } from './layers';
import { findElement, fraction, type Json } from './model';
import { forScreen, forSet, SET_SCREEN } from './set-target';
import { lab } from '../document/label';
import type { Run } from './use-doc';

/** Itens copiados; valem entre as telas do projeto enquanto o Studio está aberto. */
let clipboard: Json[] = [];
let pasted = 0;
export const elementClipboard = {
  set: (elements: Json[]): void => {
    clipboard = structuredClone(elements);
    pasted = 0;
  },
  get: (): Json[] => structuredClone(clipboard),
  size: (): number => clipboard.length,
};

type Args<C> = C extends Command<infer A> ? A : never;
/** Tira itens de uma lista e os põe num lugar da ordem de desenho, num passo de undo só. */
const leaveList: Command<{ transfer: Args<typeof transferElements>; order: Args<typeof orderElements> }> = {
  id: 'menu.elements.leave',
  label: (a) => (transferElements.label as (x: Args<typeof transferElements>) => Label)(a.transfer),
  build: (doc, a) => sequence(doc, [0, 1], (cur, i) => (i === 0 ? transferElements.build(cur, a.transfer) : orderElements.build(cur, a.order))),
};

/** Quanto a cópia se afasta do original, em fração da base, para não nascer escondida atrás dele. */
const COPY_OFFSET = 0.02;

export interface ScreenActionsContext {
  doc: LogicalDocument;
  screen: Json;
  run: Run;
  selected: readonly string[];
  select: (ids: string[]) => void;
  /** Retângulos na área base. */
  rects: ReadonlyMap<string, Rect>;
  options: LayoutOptions;
  /** Nome que um grupo novo recebe, no idioma do Studio. */
  groupName: string;
}

export interface ScreenActions {
  copy: () => void;
  cut: () => void;
  paste: () => void;
  duplicate: () => void;
  remove: () => void;
  selectAll: () => void;
  /** Tira os itens da lista, deixando-os onde estão na tela. `null` se nenhum está numa lista. */
  release: (() => void) | null;
  /** Um lugar para trás ou para a frente entre os irmãos; `null` se não há para onde ir. */
  backward: (() => void) | null;
  forward: (() => void) | null;
  /** Junta os itens soltos escolhidos num grupo livre; `null` se há menos de dois ou se já são um grupo. */
  group: (() => void) | null;
  /** Desfaz o grupo livre escolhido; `null` se a seleção não é de um. */
  ungroup: (() => void) | null;
  /** Põe itens num lugar do painel de camadas. */
  place: (ids: readonly string[], to: LayerPlace, keepGroup: boolean) => void;
  mark: (ids: readonly string[], key: 'locked' | 'hidden', on: boolean) => void;
  /** Tira o cadeado do item ou da lista em que ele está. */
  unlock: (id: string) => void;
  rename: (id: string, name: string) => void;
  renameGroup: (group: string, name: string) => void;
}

export function screenActions({ doc, screen, run, selected, select, rects, options, groupName }: ScreenActionsContext): ScreenActions {
  const screenId = String(screen.id);
  const ids = topSelection(screen, selected);
  const refs = ids.map((id) => findElement(screen, id)!);
  const locked = markedIds(screen, 'locked');
  const removable = ids.filter((id) => !locked.has(id));

  /** O item como ele fica fora do grupo: a posição que tem na tela agora. */
  const placed = (ref: (typeof refs)[number]): Json => {
    const r = rects.get(String(ref.element.id));
    if (!ref.parent || !r) return ref.element;
    const frame = baseFrame(doc);
    const [w, h] = naturalSize(doc, ref.element, frame, options);
    return { ...ref.element, position: positionFor(ref.element, { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }, frame).map(fraction) };
  };
  const copy = (): void => {
    if (refs.length) elementClipboard.set(refs.map(placed));
  };
  const remove = (): void => {
    // o cadeado também segura o Delete: um item bloqueado só sai depois de liberado
    if (removable.length && run(deleteElements, { screenId, elementIds: removable })) select([]);
  };
  const insert = (items: Insertion[], duplicate: boolean): void => {
    if (items.length && run(insertElements, { screenId, items, duplicate })) select(items.map((i) => String(i.element.id)));
  };
  const step = (delta: -1 | 1): (() => void) | null => {
    const ref = refs[0];
    if (refs.length && refs.every((r) => !r.parent)) {
      const to = stepPlace(screen, ids, delta);
      return to && to.parentId === null ? () => run(orderElements, { screenId, elementIds: ids, below: to.below }) : null;
    }
    const to = ref ? ref.index + delta : -1;
    if (refs.length !== 1 || !ref || to < 0 || to >= ref.siblings.length) return null;
    return () => run(transferElements, { screenId, elementIds: ids, parentId: String(ref.parent!.id), index: delta < 0 ? to : to + 1 });
  };
  /** Posição na tela dos itens que saem de uma lista. */
  const placedFields = (list: typeof refs): Record<string, Record<string, unknown>> => Object.fromEntries(list.filter((r) => r.parent).map((r) => [String(r.element.id), { position: placed(r).position }]));
  const put = (moved: readonly string[], to: LayerPlace, keepGroup: boolean): void => {
    const chosen = topSelection(screen, moved);
    const list = chosen.map((id) => findElement(screen, id)!);
    if (to.parentId !== null) return void run(transferElements, { screenId, elementIds: chosen, parentId: to.parentId, index: to.index });
    const order = { screenId, elementIds: chosen, below: to.below, group: keepGroup && to.group === null ? undefined : to.group };
    if (list.some((r) => r.parent)) run(leaveList, { transfer: { screenId, elementIds: chosen.filter((_, i) => list[i]!.parent), parentId: null, fields: placedFields(list) }, order });
    else run(orderElements, order);
  };
  const mark = (elementIds: readonly string[], data: EditorData, what: string, params?: Record<string, string>): void => void run(setEditorData, { screenId, elementIds: [...elementIds], data, label: lab(what, params) });
  const shared = sharedGroup(screen, ids);
  const wholeGroup = shared !== null && ids.length === groupMembers(screen, shared).length ? shared : null;
  const loose = refs.length > 1 && refs.every((r) => !r.parent);

  return {
    copy,
    cut: () => {
      copy();
      remove();
    },
    paste: () => {
      const kept = elementClipboard.get().map((e) => (screenId === SET_SCREEN ? forSet(e) : forScreen(e)));
      const elements = cloneElements(screen, kept.filter((e) => e !== null));
      if (!elements.length) return;
      const free = elements.some((e) => e.type === 'hotspot' || e.type === 'layer');
      // com um grupo escolhido, cola dentro dele; com um item de grupo, logo depois do item
      const last = refs[refs.length - 1];
      const into = free || refs.length === 0 ? null : refs.length === 1 && last!.element.type === 'container' && !elementClipboard.get().some((e) => e.id === last!.element.id) ? last!.element : last!.parent;
      const index = into && last && last.parent === into ? last.index + 1 : undefined;
      if (!into) pasted += 1;
      insert(
        elements.map((element, i) => ({ element: into ? element : shifted(element, COPY_OFFSET * pasted), parentId: into ? String(into.id) : undefined, index: index === undefined ? undefined : index + i })),
        false,
      );
    },
    duplicate: () => {
      const copies = cloneElements(screen, refs.map((r) => r.element));
      const added = new Map<Json | null, number>();
      insert(
        refs.map((r, i) => {
          const before = added.get(r.parent) ?? 0;
          added.set(r.parent, before + 1);
          // cópias de vários itens ficam juntas, na frente do último deles
          const last = Math.max(...refs.filter((x) => x.parent === r.parent).map((x) => x.index));
          return { element: r.parent ? copies[i]! : shifted(copies[i]!, COPY_OFFSET), parentId: r.parent ? String(r.parent.id) : undefined, index: last + 1 + before };
        }),
        true,
      );
    },
    remove,
    selectAll: () => select(((screen.elements ?? []) as Json[]).map((e) => String(e.id)).filter((id) => rects.has(id) && !locked.has(id) && !markedIds(screen, 'hidden').has(id))),
    release: refs.some((r) => r.parent)
      ? () => {
          const inside = refs.filter((r) => r.parent);
          run(transferElements, { screenId, elementIds: inside.map((r) => String(r.element.id)), parentId: null, fields: placedFields(inside) });
        }
      : null,
    backward: step(-1),
    forward: step(1),
    group: loose && wholeGroup === null ? () => run(groupElements, { screenId, elementIds: ids, name: freeName(groupName, groupNames(screen)) }) : null,
    ungroup: wholeGroup !== null ? () => mark(ids, { group: undefined }, 'm_ungroup', { name: wholeGroup }) : null,
    place: put,
    mark: (list, key, on) => mark(list, { [key]: on || undefined }, `m_${on ? '' : 'un'}${key}`, { id: list.length === 1 ? list[0]! : String(list.length) }),
    unlock: (id) => {
      for (let ref = findElement(screen, id); ref; ref = ref.parent && findElement(screen, String(ref.parent.id)))
        if (editorOf(ref.element).locked) return mark([String(ref.element.id)], { locked: undefined }, 'm_unlocked', { id: String(ref.element.id) });
    },
    rename: (id, name) => mark([id], { name: name.trim().slice(0, 80) || undefined }, 'm_rename', { id }),
    renameGroup: (group, name) => {
      const clean = name.trim().slice(0, 80);
      if (clean && clean !== group) mark(groupMembers(screen, group), { group: freeName(clean, groupNames(screen).filter((g) => g !== group)) }, 'm_rename', { id: group });
    },
  };
}

function shifted(e: Json, by: number): Json {
  const move = (n: number): number => fraction(n + by);
  const area = e.area as Json | undefined;
  // camada que cobre a tela: a cópia também cobre
  if (e.type === 'layer' && !Array.isArray(e.position)) return e;
  if (e.type === 'hotspot') {
    if (Array.isArray(area?.rect)) {
      const [x, y, w, h] = area.rect as [number, number, number, number];
      return { ...e, area: { ...area, rect: [Math.min(move(x), fraction(1 - w)), Math.min(move(y), fraction(1 - h)), w, h] } };
    }
    if (Array.isArray(area?.polygon)) return { ...e, area: { ...area, polygon: (area.polygon as [number, number][]).map(([x, y]) => [move(x), move(y)]) } };
    return e;
  }
  const [x, y] = (e.position as [number, number] | undefined) ?? [0.5, 0.5];
  return { ...e, position: [move(x), move(y)] };
}
