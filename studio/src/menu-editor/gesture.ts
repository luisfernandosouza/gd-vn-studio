import type { LogicalDocument } from '../document';
import { dropSlot, editRect, isMovable, moveFields, naturalSize, topSelection, type DropSlot, type ElementChange } from './edit';
import type { Frame, LayoutOptions, Rect } from './layout';
import { findElement, walkElements, type Json } from './model';
import { inside, snapMove, unionRect, type Guide, type SnapOptions } from './snap';

/** Arraste de itens pela área de edição: o que está sendo levado e o que o ponteiro diz sobre onde soltar. */
export interface DragSource {
  ids: string[];
  /** Os itens levados e tudo que há dentro deles. */
  moving: Set<string>;
  bounds: Rect;
  /** Algum dos itens está dentro de um grupo. */
  fromGroup: boolean;
}

export interface DragResult {
  dx: number;
  dy: number;
  guides: Guide[];
  slot: DropSlot | null;
}

export interface DragContext {
  doc: LogicalDocument;
  screen: Json;
  rects: ReadonlyMap<string, Rect>;
  frame: Frame;
  options: LayoutOptions;
  /** Itens com cadeado ou escondidos na edição: nenhum gesto pega neles. */
  fixed: ReadonlySet<string>;
}

export function dragSource({ screen, rects, fixed }: DragContext, selected: readonly string[]): DragSource | null {
  const ids = topSelection(screen, selected).filter((id) => rects.has(id) && !fixed.has(id) && isMovable(findElement(screen, id)!.element));
  const moving = new Set<string>();
  let fromGroup = false;
  for (const id of ids) {
    const ref = findElement(screen, id)!;
    fromGroup ||= ref.parent !== null;
    walkElements({ id: '', elements: [ref.element] }, ({ element }) => moving.add(String(element.id)));
  }
  const bounds = unionRect(ids.map((id) => rects.get(id)!));
  return bounds ? { ids, moving, bounds, fromGroup } : null;
}

/** Folga em volta do grupo, em pixels da base, para reordenar sem precisar ficar bem em cima dele. */
const GROUP_REACH = 24;

/** Lista sob o ponteiro que pode receber os itens `ids` (nenhum, se o item é novo): a mais de dentro. */
export function groupAt({ screen, rects, fixed }: DragContext, ids: readonly string[], moving: ReadonlySet<string>, x: number, y: number): Json | null {
  const refs = ids.map((id) => findElement(screen, id)!);
  if (refs.some((r) => r.element.type === 'hotspot' || r.element.type === 'layer')) return null;
  // um grupo solto não cai dentro de outro só por passar em cima dele
  const loose = refs.some((r) => r.element.type === 'container' && !r.parent);
  let found: Json | null = null;
  walkElements(screen, ({ element }) => {
    const id = String(element.id);
    const r = rects.get(id);
    if (element.type !== 'container' || !r || loose || moving.has(id) || fixed.has(id)) return;
    const box = editRect(element, r);
    const reach = refs.length > 0 && refs.every((x) => x.parent === element) ? GROUP_REACH : 0;
    if (inside({ x: box.x - reach, y: box.y - reach, w: box.w + 2 * reach, h: box.h + 2 * reach }, x, y)) found = element;
  });
  return found;
}

/** Onde os itens ficam com o ponteiro em `x`, `y`, tendo andado `dx`, `dy` desde o começo. */
export function dragTo(ctx: DragContext, source: DragSource, at: [number, number], dx: number, dy: number, snap: SnapOptions, free: boolean): DragResult {
  const group = free ? null : groupAt(ctx, source.ids, source.moving, at[0], at[1]);
  const slot = group ? dropSlot(group, ctx.rects, source.moving, at[0], at[1]) : null;
  if (slot || source.fromGroup) return { dx, dy, guides: [], slot };
  const moved = { ...source.bounds, x: source.bounds.x + dx, y: source.bounds.y + dy };
  const { rect, guides } = snapMove(moved, snap);
  return { dx: rect.x - source.bounds.x, dy: rect.y - source.bounds.y, guides, slot: null };
}

/** Campos de cada item solto na raiz. Quem sai de um grupo volta ao tamanho do conteúdo, no mesmo centro. */
export function dropFields(ctx: DragContext, source: DragSource, dx: number, dy: number): ElementChange[] {
  return source.ids.map((elementId) => {
    const { element, parent } = findElement(ctx.screen, elementId)!;
    const r = ctx.rects.get(elementId)!;
    const [w, h] = parent ? naturalSize(ctx.doc, element, ctx.frame, ctx.options) : [r.w, r.h];
    return { elementId, fields: moveFields(element, { x: r.x + dx + (r.w - w) / 2, y: r.y + dy + (r.h - h) / 2, w, h }, ctx.frame) };
  });
}
