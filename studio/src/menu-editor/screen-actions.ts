import type { LogicalDocument } from '../document';
import { cloneElements, deleteElements, insertElements, naturalSize, topSelection, transferElements, type Insertion } from './edit';
import { baseFrame, positionFor, type LayoutOptions, type Rect } from './layout';
import { findElement, fraction, type Json } from './model';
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
}

export interface ScreenActions {
  copy: () => void;
  cut: () => void;
  paste: () => void;
  duplicate: () => void;
  remove: () => void;
  selectAll: () => void;
  /** Tira os itens do grupo, deixando-os onde estão na tela. `null` se nenhum está num grupo. */
  release: (() => void) | null;
  /** Um lugar para trás ou para a frente entre os irmãos; `null` se não há para onde ir. */
  backward: (() => void) | null;
  forward: (() => void) | null;
}

export function screenActions({ doc, screen, run, selected, select, rects, options }: ScreenActionsContext): ScreenActions {
  const screenId = String(screen.id);
  const ids = topSelection(screen, selected);
  const refs = ids.map((id) => findElement(screen, id)!);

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
    if (ids.length && run(deleteElements, { screenId, elementIds: ids })) select([]);
  };
  const insert = (items: Insertion[], duplicate: boolean): void => {
    if (items.length && run(insertElements, { screenId, items, duplicate })) select(items.map((i) => String(i.element.id)));
  };
  const step = (delta: -1 | 1): (() => void) | null => {
    const ref = refs[0];
    const to = ref ? ref.index + delta : -1;
    if (refs.length !== 1 || !ref || to < 0 || to >= ref.siblings.length) return null;
    return () => run(transferElements, { screenId, elementIds: ids, parentId: ref.parent ? String(ref.parent.id) : null, index: delta < 0 ? to : to + 1 });
  };

  return {
    copy,
    cut: () => {
      copy();
      remove();
    },
    paste: () => {
      const elements = cloneElements(screen, elementClipboard.get());
      if (!elements.length) return;
      const loose = elements.some((e) => e.type === 'hotspot');
      // com um grupo escolhido, cola dentro dele; com um item de grupo, logo depois do item
      const last = refs[refs.length - 1];
      const into = loose || refs.length === 0 ? null : refs.length === 1 && last!.element.type === 'container' && !elementClipboard.get().some((e) => e.id === last!.element.id) ? last!.element : last!.parent;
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
          return { element: r.parent ? copies[i]! : shifted(copies[i]!, COPY_OFFSET), parentId: r.parent ? String(r.parent.id) : undefined, index: r.index + 1 + before };
        }),
        true,
      );
    },
    remove,
    selectAll: () => select(((screen.elements ?? []) as Json[]).map((e) => String(e.id)).filter((id) => rects.has(id))),
    release: refs.some((r) => r.parent)
      ? () => {
          const inside = refs.filter((r) => r.parent);
          run(transferElements, { screenId, elementIds: inside.map((r) => String(r.element.id)), parentId: null, fields: Object.fromEntries(inside.map((r) => [String(r.element.id), { position: placed(r).position }])) });
        }
      : null,
    backward: step(-1),
    forward: step(1),
  };
}

function shifted(e: Json, by: number): Json {
  const move = (n: number): number => fraction(n + by);
  const area = e.area as Json | undefined;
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
