import type { Command, Operation } from '../document';
import { VNError } from '../document';
import { lab, type LabelRef } from '../document/label';
import { sequence } from '../scene-editor/multi';
import { findElement, setElementField, walkElements, type Json } from './model';

/**
 * Camadas da tela (UI Spec §3.4 e §9): a ordem em que os itens são desenhados, vista da frente para o fundo, e o que o
 * autor organiza sem mudar o jogo (nome, cadeado, olho e grupo livre, no campo `editor` do item).
 */
export interface EditorData {
  name?: string;
  locked?: boolean;
  hidden?: boolean;
  /** Nome do grupo livre; só itens soltos na tela têm um. */
  group?: string;
}
export const editorOf = (e: Json): EditorData => (e.editor ?? {}) as EditorData;
export const groupOf = (e: Json): string | null => editorOf(e).group ?? null;

const rootOf = (screen: Json): Json[] => (screen.elements ?? []) as Json[];
const idOf = (e: Json): string => String(e.id);
const zOf = (e: Json): number => Number(e.z ?? 0);

/** Itens de trás para a frente, como o runtime desenha: por `z` e, entre iguais, pela ordem do arquivo. */
export const drawOrder = (list: readonly Json[]): Json[] => [...list].sort((a, b) => zOf(a) - zOf(b));

/** Ids com o cadeado ou o olho marcado, neles mesmos ou na lista em que estão. */
export function markedIds(screen: Json, key: 'locked' | 'hidden'): Set<string> {
  const out = new Set<string>();
  walkElements(screen, ({ element, parent }) => {
    if (editorOf(element)[key] || (parent && out.has(idOf(parent)))) out.add(idOf(element));
  });
  return out;
}

export const groupMembers = (screen: Json, group: string): string[] => rootOf(screen).filter((e) => groupOf(e) === group).map(idOf);

/** A seleção com os grupos livres inteiros: quem escolhe um item de fora do grupo escolhe todos. */
export function wholeGroups(screen: Json, ids: readonly string[]): string[] {
  const groups = new Set(rootOf(screen).filter((e) => ids.includes(idOf(e))).map(groupOf));
  const out = new Set(ids);
  for (const e of rootOf(screen)) if (groupOf(e) !== null && groups.has(groupOf(e))) out.add(idOf(e));
  return [...out];
}

/** Grupo livre de que todos os itens fazem parte, ou `null`. */
export function sharedGroup(screen: Json, ids: readonly string[]): string | null {
  const refs = ids.map((id) => findElement(screen, id));
  const first = refs[0] ? groupOf(refs[0].element) : null;
  return first !== null && refs.every((r) => r && !r.parent && groupOf(r.element) === first) ? first : null;
}

/** Nome que ainda não está em uso: "Grupo", "Grupo 2", "Grupo 3"… */
export function freeName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
}
export const groupNames = (screen: Json): string[] => [...new Set(rootOf(screen).map(groupOf).filter((g) => g !== null))];

// ---------------------------------------------------------------- linhas do painel

export interface LayerRow {
  key: string;
  kind: 'group' | 'item';
  /** Nome do grupo livre ou id do item. */
  id: string;
  /** O item da linha, ou os itens do grupo livre. */
  ids: string[];
  element: Json | null;
  /** Lista em que o item está. */
  parent: string | null;
  group: string | null;
  depth: number;
  expandable: boolean;
  open: boolean;
  locked: boolean;
  hidden: boolean;
  /** O cadeado ou o olho vem da lista em que o item está. */
  inherited: { locked: boolean; hidden: boolean };
}

/** Linhas do painel, com o item da frente no topo. Dentro de uma lista vale a ordem em que os itens aparecem na tela. */
export function layerRows(screen: Json, closed: ReadonlySet<string>): LayerRow[] {
  const rows: LayerRow[] = [];
  const item = (e: Json, parent: LayerRow | null, group: string | null, depth: number): void => {
    const id = idOf(e);
    const key = `item:${id}`;
    const inherited = { locked: !!parent && (parent.locked || parent.inherited.locked), hidden: !!parent && (parent.hidden || parent.inherited.hidden) };
    const kids = e.type === 'container' ? ((e.children ?? []) as Json[]) : [];
    const row: LayerRow = { key, kind: 'item', id, ids: [id], element: e, parent: parent?.id ?? null, group, depth, expandable: kids.length > 0, open: !closed.has(key), locked: !!editorOf(e).locked, hidden: !!editorOf(e).hidden, inherited };
    rows.push(row);
    if (row.open) for (const k of kids) item(k, row, null, depth + 1);
  };
  const front = drawOrder(rootOf(screen)).reverse();
  const seen = new Set<string>();
  for (const e of front) {
    const group = groupOf(e);
    if (group === null) item(e, null, null, 0);
    else if (!seen.has(group)) {
      seen.add(group);
      const members = front.filter((m) => groupOf(m) === group);
      const key = `group:${group}`;
      const open = !closed.has(key);
      rows.push({ key, kind: 'group', id: group, ids: members.map(idOf), element: null, parent: null, group, depth: 0, expandable: true, open, locked: members.every((m) => editorOf(m).locked), hidden: members.every((m) => editorOf(m).hidden), inherited: { locked: false, hidden: false } });
      if (open) for (const m of members) item(m, null, group, 1);
    }
  }
  return rows;
}

// ---------------------------------------------------------------- mudar de lugar

/** Para onde os itens vão: um lugar numa lista, ou logo na frente de `below` entre os itens soltos (`null` = no fundo). */
export type LayerPlace = { parentId: string; index: number } | { parentId: null; below: string | null; group: string | null };

/** Lugar que corresponde a soltar os itens `ids` em cima, dentro ou embaixo da linha `at`; `null` se não cabem ali. */
export function layerDrop(screen: Json, rows: readonly LayerRow[], at: number, side: 'before' | 'inside' | 'after', ids: readonly string[]): LayerPlace | null {
  const row = rows[at];
  const refs = ids.map((id) => findElement(screen, id)).filter((r) => r !== null);
  if (!row || !refs.length) return null;
  const moving = new Set(ids);
  const rest = drawOrder(rootOf(screen)).filter((e) => !moving.has(idOf(e))).map(idOf);
  const loose = (below: string | null, group: string | null): LayerPlace => ({ parentId: null, below, group });
  /** Logo atrás de um item solto. */
  const behind = (id: string): string | null => {
    if (!moving.has(id)) return rest[rest.indexOf(id) - 1] ?? null;
    const order = drawOrder(rootOf(screen)).map(idOf);
    return order.slice(0, order.indexOf(id)).reverse().find((x) => !moving.has(x)) ?? null;
  };
  const front = (id: string): string | null => (moving.has(id) ? behind(id) : id);
  const inList = (parentId: string, index: number): LayerPlace | null => {
    const fits = refs.every((r) => r.element.type !== 'hotspot' && r.element.type !== 'layer' && !findElement({ elements: [r.element] }, parentId));
    return fits ? { parentId, index } : null;
  };

  if (row.kind === 'group') {
    const top = row.ids.find((id) => !moving.has(id));
    if (side === 'before') return loose(front(row.ids[0]!), null);
    return top ? loose(top, row.id) : null;
  }
  if (row.element?.type === 'container' && (side === 'inside' || (side === 'after' && row.expandable && row.open))) {
    return inList(row.id, side === 'inside' ? ((row.element.children ?? []) as Json[]).length : 0);
  }
  if (row.parent) {
    const index = findElement(screen, row.id)!.index;
    return inList(row.parent, side === 'before' ? index : index + 1);
  }
  return loose(side === 'before' ? front(row.id) : behind(row.id), row.group);
}

/** Atrás de tudo, fora de qualquer grupo. */
export const BACK_PLACE: LayerPlace = { parentId: null, below: null, group: null };

/** Um passo para a frente (1) ou para trás (-1). Um grupo livre anda inteiro, e o item dentro dele não sai dele. */
export function stepPlace(screen: Json, ids: readonly string[], delta: -1 | 1): LayerPlace | null {
  const order = drawOrder(rootOf(screen));
  const chosen = new Set(ids);
  const shared = sharedGroup(screen, ids);
  const inGroup = shared !== null && ids.length < groupMembers(screen, shared).length ? shared : null;
  const units: string[][] = [];
  const at = new Map<string, string[]>();
  for (const e of order) {
    const group = groupOf(e);
    if (inGroup !== null ? group !== inGroup : false) continue;
    const unit = inGroup === null && group !== null ? at.get(group) : undefined;
    if (unit) unit.push(idOf(e));
    else {
      const fresh = [idOf(e)];
      units.push(fresh);
      if (group !== null) at.set(group, fresh);
    }
  }
  const mine = units.map((u, i) => (u.some((id) => chosen.has(id)) ? i : -1)).filter((i) => i >= 0);
  if (!mine.length) return null;
  const next = units[delta > 0 ? mine[mine.length - 1]! + 1 : mine[0]! - 1];
  if (!next) return null;
  const rest = order.map(idOf).filter((id) => !chosen.has(id));
  return { parentId: null, below: delta > 0 ? next[next.length - 1]! : (rest[rest.indexOf(next[0]!) - 1] ?? null), group: inGroup };
}

const names = (ids: readonly string[]): string => (ids.length === 1 ? ids[0]! : String(ids.length));

/**
 * Põe itens soltos logo na frente de `below`. O `z` só muda quando o do item não cabe entre os vizinhos, e a ordem do
 * arquivo só muda para os itens levados. `group` ausente mantém o grupo de cada um.
 */
export const orderElements: Command<{ screenId: string; elementIds: string[]; below: string | null; group?: string | null }> = {
  id: 'menu.elements.order',
  label: (a) => lab('m_element_reorder', { id: names(a.elementIds) }),
  build(doc, { screenId, elementIds, below, group }) {
    const root = rootOf(doc.ui[screenId] ?? {});
    const all = drawOrder(root);
    const moving = all.filter((e) => elementIds.includes(idOf(e)));
    const rest = all.filter((e) => !elementIds.includes(idOf(e)));
    const at = below === null ? 0 : rest.findIndex((e) => idOf(e) === below) + 1;
    if (below !== null && at === 0) throw new VNError('NOT_FOUND', `/ui/${screenId}: elemento ${below} não existe.`);
    let prev = at > 0 ? { id: idOf(rest[at - 1]!), z: zOf(rest[at - 1]!) } : null;
    const next = at < rest.length ? { id: idOf(rest[at]!), z: zOf(rest[at]!) } : null;
    const order = root.map(idOf).filter((id) => !elementIds.includes(id));
    const depth = new Map<string, number>();
    for (const e of moving) {
      const id = idOf(e);
      const z = Math.max(prev?.z ?? -Infinity, Math.min(next?.z ?? Infinity, zOf(e)));
      depth.set(id, z);
      order.splice(prev && (prev.z === z || next?.z !== z) ? order.indexOf(prev.id) + 1 : next ? order.indexOf(next.id) : order.length, 0, id);
      prev = { id, z };
    }
    const steps = moving.map(idOf).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return sequence(doc, steps, (cur, elementId) => {
      const list = rootOf(cur.ui[screenId]!);
      const e = list.find((x) => idOf(x) === elementId)!;
      const ops: Operation[] = [];
      const z = depth.get(elementId)!;
      if (z !== zOf(e)) ops.push(...setElementField.build(cur, { screenId, elementId, field: 'z', value: z || undefined }));
      if (group !== undefined && group !== groupOf(e)) ops.push(...writeEditor(`/ui/${screenId}/elements/@${elementId}`, e, { group: group ?? undefined }));
      const before = order[order.indexOf(elementId) - 1];
      const to = before === undefined ? 0 : list.filter((x) => x !== e).findIndex((x) => idOf(x) === before) + 1;
      if (to !== list.indexOf(e)) ops.push({ op: 'move', from: `/ui/${screenId}/elements/@${elementId}`, path: `/ui/${screenId}/elements/${to}` });
      return ops;
    });
  },
};

// ---------------------------------------------------------------- nome, cadeado, olho e grupo

/** Troca dados do campo `editor` sem tocar no que este Studio não conhece; o campo some quando fica vazio. */
export function writeEditor(path: string, owner: Json, data: EditorData): Operation[] {
  const old = owner.editor as Json | undefined;
  const next = Object.fromEntries(Object.entries({ ...old, ...data }).filter(([, v]) => v !== undefined && v !== false && v !== ''));
  if (JSON.stringify(next) === JSON.stringify(old ?? {})) return [];
  if (!Object.keys(next).length) return old ? [{ op: 'remove', path: `${path}/editor` }] : [];
  return [{ op: old ? 'replace' : 'add', path: `${path}/editor`, value: next as never }];
}

export interface EditorChange {
  screenId: string;
  elementIds: string[];
  data: EditorData;
  label: LabelRef;
}
export const setEditorData: Command<EditorChange> = {
  id: 'menu.elements.editor',
  label: (a) => a.label,
  build: (doc, { screenId, elementIds, data }) =>
    sequence(doc, elementIds, (cur, id) => {
      const ref = findElement(cur.ui[screenId] ?? {}, id);
      if (!ref) throw new VNError('NOT_FOUND', `/ui/${screenId}: elemento ${id} não existe.`);
      return writeEditor(ref.path, ref.element, data);
    }),
};

/** Junta itens soltos num grupo livre: ficam onde estão na tela e passam a ser vizinhos na ordem de desenho. */
export const groupElements: Command<{ screenId: string; elementIds: string[]; name: string }> = {
  id: 'menu.elements.group',
  label: (a) => lab('m_group', { name: a.name }),
  build(doc, { screenId, elementIds, name }) {
    const screen = doc.ui[screenId] ?? {};
    const chosen = drawOrder(rootOf(screen)).map(idOf);
    const members = chosen.filter((id) => elementIds.includes(id));
    if (members.length !== elementIds.length || members.length < 2) throw new VNError('VALIDATION_FAILED', 'Escolha dois ou mais itens soltos na tela.');
    // o grupo fica na altura do item mais da frente
    const top = chosen.indexOf(members[members.length - 1]!);
    const below = chosen.slice(0, top).reverse().find((id) => !members.includes(id)) ?? null;
    return orderElements.build(doc, { screenId, elementIds: members, below, group: name });
  },
};

/** Nome legível da tela ou do cenário (`editor.name`). */
export const setOwnerName: Command<{ section: 'ui' | 'sets'; id: string; name: string | undefined }> = {
  id: 'menu.owner.rename',
  label: (a) => lab('m_rename', { id: a.id }),
  build(doc, { section, id, name }) {
    const owner = doc[section][id];
    if (!owner) throw new VNError('NOT_FOUND', `/${section}/${id} não existe.`);
    return writeEditor(`/${section}/${id}`, owner, { name });
  },
};
