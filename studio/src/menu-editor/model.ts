import type { Command, LogicalDocument, Operation } from '../document';
import { VNError } from '../document';
import { ID_PATTERN, uniqueName } from '../project-manager/ids';
import { lab } from '../document/label';

/**
 * Modelo do Editor de telas (M7-01; UI Spec §9, Req §11). Cada ação do autor vira operações JSON Patch
 * sobre `ui`, `sets` ou `theme` do documento lógico (M6-02): um passo de undo, gravação contínua e o
 * mesmo caminho dos plugins. Elementos, camadas e hotspots são endereçados por `@<id>`; ações não têm
 * id, então usam o índice na lista.
 */
export type Json = Record<string, unknown>;

export const SCREEN_KINDS = ['title', 'pause', 'save', 'load', 'settings', 'gallery', 'credits', 'hud', 'custom'] as const;
export type ScreenKind = (typeof SCREEN_KINDS)[number];

export const ELEMENT_TYPES = ['button', 'image', 'label', 'hotspot', 'slider', 'toggle', 'select', 'slot_grid', 'gallery_grid', 'backlog_list', 'container', 'records_list', 'licenses_list'] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

/** Tipos que o jogador aciona (precisam de nome para teclado e foco alcançável). */
export const INTERACTIVE_TYPES: readonly string[] = ['button', 'hotspot', 'slider', 'toggle', 'select', 'slot_grid'];
export const isInteractive = (el: Json): boolean => INTERACTIVE_TYPES.includes(String(el.type));

export const screensOf = (doc: LogicalDocument): Json[] => Object.values(doc.ui);
export const setsOf = (doc: LogicalDocument): Json[] => Object.values(doc.sets);
export const themeStylesOf = (doc: LogicalDocument): Record<string, Json> => ((doc.theme.styles ?? {}) as Record<string, Json>);

/** Resolução base do projeto (`project.json → settings.resolution`); 1920×1080 por padrão. */
export function baseResolution(doc: LogicalDocument): [number, number] {
  const r = ((doc.project.settings as Json | undefined)?.resolution ?? [1920, 1080]) as number[];
  return [r[0] ?? 1920, r[1] ?? 1080];
}

const needScreen = (doc: LogicalDocument, id: string): Json => {
  const s = doc.ui[id];
  if (!s) throw new VNError('NOT_FOUND', `/ui/${id}: tela não existe.`);
  return s;
};
const needSet = (doc: LogicalDocument, id: string): Json => {
  const s = doc.sets[id];
  if (!s) throw new VNError('NOT_FOUND', `/sets/${id}: cenário não existe.`);
  return s;
};

export interface ElementRef {
  element: Json;
  /** Ponteiro JSON com `@<id>` (ex.: `/ui/title/elements/@menu/children/@btn_new_game`). */
  path: string;
  /** Lista que contém o elemento e o índice dele. */
  siblings: Json[];
  index: number;
  parent: Json | null;
}

/** Percorre todos os elementos da tela, em profundidade, na ordem do arquivo. */
export function walkElements(screen: Json, visit: (ref: ElementRef) => void): void {
  const go = (list: Json[], base: string, parent: Json | null): void => {
    list.forEach((element, index) => {
      const path = `${base}/@${String(element.id)}`;
      visit({ element, path, siblings: list, index, parent });
      if (element.type === 'container' && Array.isArray(element.children)) go(element.children as Json[], `${path}/children`, element);
    });
  };
  go((screen.elements ?? []) as Json[], `/ui/${String(screen.id)}/elements`, null);
}

export function findElement(screen: Json, elementId: string): ElementRef | null {
  let found: ElementRef | null = null;
  walkElements(screen, (ref) => {
    if (!found && ref.element.id === elementId) found = ref;
  });
  return found;
}

export const elementsOf = (screen: Json): Json[] => {
  const out: Json[] = [];
  walkElements(screen, (r) => out.push(r.element));
  return out;
};

const needElement = (doc: LogicalDocument, screenId: string, elementId: string): ElementRef => {
  const ref = findElement(needScreen(doc, screenId), elementId);
  if (!ref) throw new VNError('NOT_FOUND', `/ui/${screenId}: elemento ${elementId} não existe.`);
  return ref;
};

/** Id novo, legível e único na tela (`btn_2`, `btn_3`…). */
export function uniqueElementId(screen: Json, base: string): string {
  return uniqueName(base, elementsOf(screen).map((e) => String(e.id)));
}

const ID_BASE: Record<string, string> = { button: 'btn', image: 'img', label: 'txt', hotspot: 'hotspot', slider: 'slider', toggle: 'toggle', select: 'select', slot_grid: 'slots', gallery_grid: 'gallery', backlog_list: 'backlog', container: 'group', records_list: 'records', licenses_list: 'licenses' };

/** Elemento novo de cada tipo da biblioteca, já com os campos obrigatórios do schema. */
export function newElement(type: ElementType, id: string, extra: Json = {}): Json {
  const base: Json = { id, type, position: [0.5, 0.5] };
  switch (type) {
    case 'button':
      return { ...base, text: 'Botão', actions: [], ...extra };
    case 'image':
      return { ...base, asset: '', ...extra };
    case 'label':
      return { ...base, text: 'Texto', ...extra };
    case 'hotspot':
      return { ...base, area: { rect: [0.4, 0.4, 0.2, 0.2] }, highlight: 'glow', cursor: 'use', label: 'Área', actions: [], ...extra };
    case 'slider':
      return { ...base, bind: 'volume.master', min: 0, max: 1, step: 0.05, ...extra };
    case 'toggle':
      return { ...base, bind: 'subtitles', ...extra };
    case 'select':
      return { ...base, bind: 'locale', ...extra };
    case 'slot_grid':
      return { ...base, mode: 'save', columns: 3, rows: 2, ...extra };
    case 'gallery_grid':
      return { ...base, source: 'images', columns: 4, ...extra };
    case 'backlog_list':
      return { ...base, max_items: 50, ...extra };
    case 'container':
      return { ...base, layout: 'column', spacing: 12, children: [], ...extra };
    case 'records_list':
      return { ...base, board: '', ...extra };
    case 'licenses_list':
      return { ...base, ...extra };
  }
}
export const elementIdBase = (type: string): string => ID_BASE[type] ?? 'elem';

const round = (n: number, digits = 4): number => Number(n.toFixed(digits));
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
export const fraction = (n: number): number => round(clamp01(n));

// ---------------------------------------------------------------- telas

export interface CreateScreenArgs {
  id: string;
  kind: ScreenKind;
  /** Conteúdo inicial (um modelo de tela); sem ele, a tela nasce vazia. */
  template?: Json;
}

export function validateScreenId(doc: LogicalDocument, id: string): string | null {
  if (!ID_PATTERN.test(id)) return 'Use letras minúsculas, números e _, começando por letra (até 64).';
  if (doc.ui[id]) return 'Já existe uma tela com este nome.';
  return null;
}

export const createScreen: Command<CreateScreenArgs> = {
  id: 'menu.screen.create',
  label: (a) => lab('m_screen_create', { id: a.id }),
  build(doc, a) {
    const problem = validateScreenId(doc, a.id);
    if (problem) throw new VNError('VALIDATION_FAILED', problem);
    const value = { ...structuredClone(a.template ?? { elements: [] }), id: a.id, kind: a.kind } as Json;
    return [{ op: 'add', path: `/ui/${a.id}`, value: value as never }];
  },
};

export const deleteScreen: Command<{ id: string }> = {
  id: 'menu.screen.delete',
  label: (a) => lab('m_screen_delete', { id: a.id }),
  build(doc, a) {
    needScreen(doc, a.id);
    return [{ op: 'remove', path: `/ui/${a.id}` }];
  },
};

export type ScreenField = 'set' | 'background' | 'music' | 'transition' | 'modal' | 'focus_start' | 'back';

/** Grava (ou apaga, com `undefined`) um campo da tela. */
export const setScreenField: Command<{ screenId: string; field: ScreenField; value: unknown }> = {
  id: 'menu.screen.set_field',
  label: (a) => lab('m_screen_field', { field: a.field, screen: a.screenId }),
  build(doc, a) {
    const screen = needScreen(doc, a.screenId);
    return writeField(`/ui/${a.screenId}`, screen, a.field, a.value);
  },
};

/** Operação que cria, troca ou apaga a chave `field` de `owner` (no caminho `base`). */
function writeField(base: string, owner: Json, field: string, value: unknown): Operation[] {
  const path = `${base}/${field}`;
  const has = Object.hasOwn(owner, field);
  if (value === undefined) return has ? [{ op: 'remove', path }] : [];
  return [{ op: has ? 'replace' : 'add', path, value: value as never }];
}

// ------------------------------------------------------------ elementos

export interface AddElementArgs {
  screenId: string;
  element: Json;
  /** Container que recebe o elemento; sem ele, vai para a raiz da tela. */
  parentId?: string;
  index?: number;
}

export const addElement: Command<AddElementArgs> = {
  id: 'menu.element.add',
  label: (a) => lab('m_element_add', { type: String(a.element.type), id: String(a.element.id) }),
  build(doc, a) {
    const screen = needScreen(doc, a.screenId);
    const id = String(a.element.id);
    if (!ID_PATTERN.test(id)) throw new VNError('VALIDATION_FAILED', 'Nome de elemento inválido.');
    if (findElement(screen, id)) throw new VNError('VALIDATION_FAILED', `Já existe um elemento chamado ${id} nesta tela.`);
    let listPath = `/ui/${a.screenId}/elements`;
    if (a.parentId) {
      const parent = needElement(doc, a.screenId, a.parentId);
      if (parent.element.type !== 'container') throw new VNError('VALIDATION_FAILED', 'Só um grupo (container) recebe elementos dentro dele.');
      listPath = `${parent.path}/children`;
    }
    return [{ op: 'add', path: `${listPath}/${a.index ?? '-'}`, value: a.element as never }];
  },
};

export const deleteElement: Command<{ screenId: string; elementId: string }> = {
  id: 'menu.element.delete',
  label: (a) => lab('m_element_delete', { id: a.elementId }),
  build: (doc, a) => [{ op: 'remove', path: needElement(doc, a.screenId, a.elementId).path }],
};

export const ELEMENT_FIELDS = ['text', 'tooltip', 'icon', 'asset', 'style', 'position', 'pivot', 'size', 'anchor', 'z', 'visible_if', 'enabled_if', 'shortcut', 'focus', 'appear', 'animation', 'align', 'label', 'area', 'cursor', 'highlight', 'layout', 'spacing', 'columns', 'rows', 'bind', 'min', 'max', 'step', 'options', 'mode', 'source', 'board', 'max_items'] as const;

/** Grava (ou apaga, com `undefined`) um campo do elemento: texto, estilo, posição, condição… */
export const setElementField: Command<{ screenId: string; elementId: string; field: string; value: unknown }> = {
  id: 'menu.element.set_field',
  label: (a) => lab('m_element_field', { field: a.field, id: a.elementId }),
  build(doc, a) {
    if (a.field === 'id' || a.field === 'type') throw new VNError('VALIDATION_FAILED', 'O nome e o tipo do elemento não mudam.');
    const ref = needElement(doc, a.screenId, a.elementId);
    return writeField(ref.path, ref.element, a.field, a.value);
  },
};

/** Move o elemento para `position` (fração da resolução base, limitada a 0–1 e arredondada). */
export const moveElement: Command<{ screenId: string; elementId: string; position: [number, number] }> = {
  id: 'menu.element.move',
  label: (a) => lab('m_element_move', { id: a.elementId }),
  build(doc, a) {
    const ref = needElement(doc, a.screenId, a.elementId);
    return writeField(ref.path, ref.element, 'position', [fraction(a.position[0]), fraction(a.position[1])]);
  },
};

/** Muda a ordem do elemento entre os irmãos (a ordem também é a de foco dentro de um container). */
export const reorderElement: Command<{ screenId: string; elementId: string; toIndex: number }> = {
  id: 'menu.element.reorder',
  label: (a) => lab('m_element_reorder', { id: a.elementId }),
  build(doc, a) {
    const ref = needElement(doc, a.screenId, a.elementId);
    const to = Math.min(Math.max(0, a.toIndex), ref.siblings.length - 1);
    if (to === ref.index) return [];
    return [{ op: 'move', from: ref.path, path: `${ref.path.slice(0, ref.path.lastIndexOf('/@'))}/${to}` }];
  },
};

/** Duplica o elemento (com filhos) com ids novos. */
export const duplicateElement: Command<{ screenId: string; elementId: string }> = {
  id: 'menu.element.duplicate',
  label: (a) => lab('m_element_duplicate', { id: a.elementId }),
  build(doc, a) {
    const screen = needScreen(doc, a.screenId);
    const ref = needElement(doc, a.screenId, a.elementId);
    const taken = elementsOf(screen).map((e) => String(e.id));
    const copy = structuredClone(ref.element);
    const rename = (e: Json): void => {
      const id = uniqueName(String(e.id), taken);
      taken.push(id);
      e.id = id;
      if (Array.isArray(e.children)) (e.children as Json[]).forEach(rename);
    };
    rename(copy);
    const pos = copy.position as [number, number] | undefined;
    if (pos) copy.position = [fraction(pos[0] + 0.02), fraction(pos[1] + 0.02)];
    return [{ op: 'add', path: `${ref.path.slice(0, ref.path.lastIndexOf('/@'))}/${ref.index + 1}`, value: copy as never }];
  },
};

// ---------------------------------------------------------------- ações

/** Quem tem uma lista de ações: uma tela, um elemento dela, ou um hotspot de um cenário. */
export type ActionOwner = { kind: 'screen'; screenId: string; elementId?: string } | { kind: 'hotspot'; setId: string; hotspotId: string };
export type ActionList = 'actions' | 'on_hover' | 'on_open' | 'on_close' | 'back' | 'on_press' | 'on_release';

function ownerOf(doc: LogicalDocument, owner: ActionOwner): { path: string; object: Json } {
  if (owner.kind === 'screen') {
    if (!owner.elementId) return { path: `/ui/${owner.screenId}`, object: needScreen(doc, owner.screenId) };
    const ref = needElement(doc, owner.screenId, owner.elementId);
    return { path: ref.path, object: ref.element };
  }
  const set = needSet(doc, owner.setId);
  const spot = ((set.hotspots ?? []) as Json[]).find((h) => h.id === owner.hotspotId);
  if (!spot) throw new VNError('NOT_FOUND', `/sets/${owner.setId}: hotspot ${owner.hotspotId} não existe.`);
  return { path: `/sets/${owner.setId}/hotspots/@${owner.hotspotId}`, object: spot };
}

export const actionsOf = (doc: LogicalDocument, owner: ActionOwner, list: ActionList): Json[] => ((ownerOf(doc, owner).object[list] ?? []) as Json[]);

export interface ActionArgs {
  owner: ActionOwner;
  list: ActionList;
}

export const addAction: Command<ActionArgs & { action: Json; index?: number }> = {
  id: 'menu.action.add',
  label: (a) => lab('m_action_add', { action: String(a.action.do) }),
  build(doc, a) {
    const { path, object } = ownerOf(doc, a.owner);
    if (!Array.isArray(object[a.list])) return [{ op: Object.hasOwn(object, a.list) ? 'replace' : 'add', path: `${path}/${a.list}`, value: [a.action] as never }];
    return [{ op: 'add', path: `${path}/${a.list}/${a.index ?? '-'}`, value: a.action as never }];
  },
};

/** Troca a ação inteira (mudar o tipo da frase) ou, com `field`, grava um parâmetro dela. */
export const setAction: Command<ActionArgs & { index: number; field?: string; value?: unknown; action?: Json }> = {
  id: 'menu.action.set',
  label: (a) => lab('m_action_edit', { n: a.index + 1 }),
  build(doc, a) {
    const { path, object } = ownerOf(doc, a.owner);
    const list = (object[a.list] ?? []) as Json[];
    const current = list[a.index];
    if (!current) throw new VNError('NOT_FOUND', `${path}/${a.list}/${a.index}: ação não existe.`);
    const base = `${path}/${a.list}/${a.index}`;
    if (a.action) return [{ op: 'replace', path: base, value: a.action as never }];
    return writeField(base, current, a.field as string, a.value);
  },
};

export const removeAction: Command<ActionArgs & { index: number }> = {
  id: 'menu.action.remove',
  label: (a) => lab('m_action_remove', { n: a.index + 1 }),
  build(doc, a) {
    const { path, object } = ownerOf(doc, a.owner);
    const list = (object[a.list] ?? []) as Json[];
    if (!list[a.index]) throw new VNError('NOT_FOUND', `${path}/${a.list}/${a.index}: ação não existe.`);
    // lista que fica vazia some do arquivo, em vez de sobrar `actions: []` em tela e set
    return list.length === 1 && a.list !== 'actions' ? [{ op: 'remove', path: `${path}/${a.list}` }] : [{ op: 'remove', path: `${path}/${a.list}/${a.index}` }];
  },
};

export const moveAction: Command<ActionArgs & { index: number; toIndex: number }> = {
  id: 'menu.action.move',
  label: (a) => lab('m_action_reorder', { n: a.index + 1 }),
  build(doc, a) {
    const { path, object } = ownerOf(doc, a.owner);
    const list = (object[a.list] ?? []) as Json[];
    const to = Math.min(Math.max(0, a.toIndex), list.length - 1);
    if (!list[a.index] || to === a.index) return [];
    return [{ op: 'move', from: `${path}/${a.list}/${a.index}`, path: `${path}/${a.list}/${to}` }];
  },
};

// ------------------------------------------------------------- estilos

/** Cria ou troca um estilo de botão do tema (`theme.json → styles`). */
export const setThemeStyle: Command<{ name: string; style: Json }> = {
  id: 'menu.style.set',
  label: (a) => lab('m_style_save', { name: a.name }),
  build(doc, a) {
    if (!ID_PATTERN.test(a.name)) throw new VNError('VALIDATION_FAILED', 'Nome de estilo inválido.');
    const styles = doc.theme.styles as Json | undefined;
    if (!styles) return [{ op: Object.hasOwn(doc.theme, 'styles') ? 'replace' : 'add', path: '/theme/styles', value: { [a.name]: a.style } as never }];
    return [{ op: Object.hasOwn(styles, a.name) ? 'replace' : 'add', path: `/theme/styles/${a.name}`, value: a.style as never }];
  },
};

/** Grava (ou apaga) um campo de um estilo existente (`image`, `text_color`, `hover`…). */
export const setStyleField: Command<{ name: string; field: string; value: unknown }> = {
  id: 'menu.style.set_field',
  label: (a) => lab('m_style_field', { field: a.field, name: a.name }),
  build(doc, a) {
    const style = themeStylesOf(doc)[a.name];
    if (!style) throw new VNError('NOT_FOUND', `/theme/styles/${a.name}: estilo não existe.`);
    return writeField(`/theme/styles/${a.name}`, style, a.field, a.value);
  },
};

export const deleteThemeStyle: Command<{ name: string }> = {
  id: 'menu.style.delete',
  label: (a) => lab('m_style_delete', { name: a.name }),
  build(doc, a) {
    if (!themeStylesOf(doc)[a.name]) throw new VNError('NOT_FOUND', `/theme/styles/${a.name}: estilo não existe.`);
    const users: string[] = [];
    for (const screen of screensOf(doc)) walkElements(screen, (r) => r.element.style === a.name && users.push(`${String(screen.id)}/${String(r.element.id)}`));
    if (users.length) throw new VNError('VALIDATION_FAILED', `O estilo está em uso: ${users.slice(0, 3).join(', ')}.`);
    return [{ op: 'remove', path: `/theme/styles/${a.name}` }];
  },
};

// ------------------------------------------------------- sets (cenários)

export const createSet: Command<{ id: string; firstLayer: { id: string; asset: string }; description?: string; name?: string }> = {
  id: 'menu.set.create',
  label: (a) => lab('m_set_create', { id: a.id }),
  build(doc, a) {
    if (!ID_PATTERN.test(a.id)) throw new VNError('VALIDATION_FAILED', 'Nome de cenário inválido.');
    if (doc.sets[a.id]) throw new VNError('VALIDATION_FAILED', 'Já existe um cenário com este nome.');
    const value: Json = { id: a.id, ...(a.description ? { description: a.description } : {}), ...(a.name ? { editor: { name: a.name } } : {}), layers: [{ id: a.firstLayer.id, asset: a.firstLayer.asset }] };
    return [{ op: 'add', path: `/sets/${a.id}`, value: value as never }];
  },
};

export const deleteSet: Command<{ id: string }> = {
  id: 'menu.set.delete',
  label: (a) => lab('m_set_delete', { id: a.id }),
  build(doc, a) {
    needSet(doc, a.id);
    const users = screensOf(doc).filter((s) => s.set === a.id).map((s) => String(s.id));
    if (users.length) throw new VNError('VALIDATION_FAILED', `O cenário é fundo das telas: ${users.join(', ')}.`);
    return [{ op: 'remove', path: `/sets/${a.id}` }];
  },
};

export const setSetField: Command<{ setId: string; field: 'description'; value: string | undefined }> = {
  id: 'menu.set.set_field',
  label: (a) => lab('m_set_field', { field: a.field, set: a.setId }),
  build: (doc, a) => writeField(`/sets/${a.setId}`, needSet(doc, a.setId), a.field, a.value),
};

const needLayer = (doc: LogicalDocument, setId: string, layerId: string): Json => {
  const layer = ((needSet(doc, setId).layers ?? []) as Json[]).find((l) => l.id === layerId);
  if (!layer) throw new VNError('NOT_FOUND', `/sets/${setId}: camada ${layerId} não existe.`);
  return layer;
};

export const addLayer: Command<{ setId: string; layer: Json; index?: number }> = {
  id: 'menu.layer.add',
  label: (a) => lab('m_layer_add', { id: String(a.layer.id) }),
  build(doc, a) {
    const set = needSet(doc, a.setId);
    const id = String(a.layer.id);
    if (!ID_PATTERN.test(id)) throw new VNError('VALIDATION_FAILED', 'Nome de camada inválido.');
    if (((set.layers ?? []) as Json[]).some((l) => l.id === id)) throw new VNError('VALIDATION_FAILED', 'Já existe uma camada com este nome.');
    return [{ op: 'add', path: `/sets/${a.setId}/layers/${a.index ?? '-'}`, value: a.layer as never }];
  },
};

export const removeLayer: Command<{ setId: string; layerId: string }> = {
  id: 'menu.layer.remove',
  label: (a) => lab('m_layer_remove', { id: a.layerId }),
  build(doc, a) {
    const set = needSet(doc, a.setId);
    needLayer(doc, a.setId, a.layerId);
    if (((set.layers ?? []) as Json[]).length === 1) throw new VNError('VALIDATION_FAILED', 'Um cenário precisa de ao menos uma camada.');
    const spot = ((set.hotspots ?? []) as Json[]).find((h) => (h.area as Json | undefined)?.layer === a.layerId);
    if (spot) throw new VNError('VALIDATION_FAILED', `A camada é a área do hotspot ${String(spot.id)}.`);
    return [{ op: 'remove', path: `/sets/${a.setId}/layers/@${a.layerId}` }];
  },
};

export const setLayerField: Command<{ setId: string; layerId: string; field: string; value: unknown }> = {
  id: 'menu.layer.set_field',
  label: (a) => lab('m_layer_field', { field: a.field, layer: a.layerId }),
  build: (doc, a) => writeField(`/sets/${a.setId}/layers/@${a.layerId}`, needLayer(doc, a.setId, a.layerId), a.field, a.value),
};

/** Cria ou troca um estado nomeado da camada (`asset`, `visible`, `opacity`, `tint`). */
export const setLayerState: Command<{ setId: string; layerId: string; state: string; value: Json }> = {
  id: 'menu.layer.set_state',
  label: (a) => lab('m_layer_state', { state: a.state, layer: a.layerId }),
  build(doc, a) {
    if (!ID_PATTERN.test(a.state)) throw new VNError('VALIDATION_FAILED', 'Nome de estado inválido.');
    const layer = needLayer(doc, a.setId, a.layerId);
    const base = `/sets/${a.setId}/layers/@${a.layerId}`;
    const states = layer.states as Json | undefined;
    if (!states) return [{ op: 'add', path: `${base}/states`, value: { [a.state]: a.value } as never }];
    return [{ op: Object.hasOwn(states, a.state) ? 'replace' : 'add', path: `${base}/states/${a.state}`, value: a.value as never }];
  },
};

export const removeLayerState: Command<{ setId: string; layerId: string; state: string }> = {
  id: 'menu.layer.remove_state',
  label: (a) => lab('m_state_remove', { state: a.state }),
  build(doc, a) {
    const layer = needLayer(doc, a.setId, a.layerId);
    const states = (layer.states ?? {}) as Json;
    if (!Object.hasOwn(states, a.state)) throw new VNError('NOT_FOUND', `Estado ${a.state} não existe.`);
    const base = `/sets/${a.setId}/layers/@${a.layerId}`;
    return Object.keys(states).length === 1 ? [{ op: 'remove', path: `${base}/states` }] : [{ op: 'remove', path: `${base}/states/${a.state}` }];
  },
};

export const addSetHotspot: Command<{ setId: string; hotspot: Json }> = {
  id: 'menu.hotspot.add',
  label: (a) => lab('m_hotspot_add', { id: String(a.hotspot.id) }),
  build(doc, a) {
    const set = needSet(doc, a.setId);
    const id = String(a.hotspot.id);
    if (!ID_PATTERN.test(id)) throw new VNError('VALIDATION_FAILED', 'Nome de hotspot inválido.');
    if (((set.hotspots ?? []) as Json[]).some((h) => h.id === id)) throw new VNError('VALIDATION_FAILED', 'Já existe um hotspot com este nome.');
    if (!Array.isArray(set.hotspots)) return [{ op: 'add', path: `/sets/${a.setId}/hotspots`, value: [a.hotspot] as never }];
    return [{ op: 'add', path: `/sets/${a.setId}/hotspots/-`, value: a.hotspot as never }];
  },
};

export const setSetHotspotField: Command<{ setId: string; hotspotId: string; field: string; value: unknown }> = {
  id: 'menu.hotspot.set_field',
  label: (a) => lab('m_hotspot_field', { field: a.field, id: a.hotspotId }),
  build(doc, a) {
    const { path, object } = ownerOf(doc, { kind: 'hotspot', setId: a.setId, hotspotId: a.hotspotId });
    return writeField(path, object, a.field, a.value);
  },
};

export const removeSetHotspot: Command<{ setId: string; hotspotId: string }> = {
  id: 'menu.hotspot.remove',
  label: (a) => lab('m_hotspot_remove', { id: a.hotspotId }),
  build(doc, a) {
    const { path } = ownerOf(doc, { kind: 'hotspot', setId: a.setId, hotspotId: a.hotspotId });
    const spots = (needSet(doc, a.setId).hotspots ?? []) as Json[];
    return spots.length === 1 ? [{ op: 'remove', path: `/sets/${a.setId}/hotspots` }] : [{ op: 'remove', path }];
  },
};

/** O item selecionado, se ele ainda existe na tela. */
export const selectedRef = (screen: Json | null, id: string | null): ElementRef | null => (screen && id ? findElement(screen, id) : null);
