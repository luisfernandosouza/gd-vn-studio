import type { LogicalDocument } from '../document';
import type { Json } from './nodes';

/**
 * Modelo puro do Condition Editor (M6-06; Req §3.1, Data Model §5 e §6): o catálogo de variáveis que
 * o autor escolhe pelo nome, os operadores que cada tipo aceita e as transformações imutáveis das
 * árvores de condição e das expressões de valor. Nada aqui cria um formato próprio: tudo continua
 * sendo o JSON do schema (`Condition`, `ValueExpr`, `Effect`).
 */
export type VarType = 'boolean' | 'integer' | 'number' | 'string' | 'enum';

export interface VarInfo {
  /** Referência qualificada, a que vai para o JSON (`character.alice.affection`). */
  id: string;
  /** Nome curto mostrado ao autor. */
  label: string;
  /** Agrupa a lista: `global`, `character`, `chapter`, `scene`, `sys`, `other`. */
  group: 'global' | 'character' | 'chapter' | 'scene' | 'sys' | 'other';
  type: VarType;
  min?: number;
  max?: number;
  values?: string[];
  labels?: Record<string, string>;
  writable: boolean;
  /** `on_overflow: reject`: um efeito que passa do limite desfaz a transação (F3.14). */
  reject?: boolean;
  /** `constraints.max_length` de uma string (com `reject`, passar dele desfaz a transação). */
  maxLength?: number;
}

export const VAR_GROUPS = ['global', 'character', 'chapter', 'scene', 'sys', 'other'] as const;

const SYS_FIXED: [string, VarType][] = [
  ['sys.chapter.id', 'string'],
  ['sys.scene.id', 'string'],
  ['sys.selection_count', 'integer'],
  ['sys.locale', 'string'],
  ['sys.ui.has_save', 'boolean'],
  ['sys.ui.in_game', 'boolean'],
  ['sys.ui.activity', 'boolean'],
  ['sys.ui.activity_skippable', 'boolean'],
  ['sys.ui.platform', 'string'],
  ['sys.ui.has_minigames', 'boolean'],
  ['sys.ui.last_activity_outcome', 'string'],
  ['sys.ui.last_record_rank', 'integer'],
  ['sys.ui.content_filter', 'boolean'],
  ['sys.ui.has_gallery', 'boolean'],
  ['sys.ui.content_filter_available', 'boolean'],
  ['sys.save_modified', 'boolean'],
];

interface VarDef extends Json {
  key: string;
  name?: string;
  type: VarType;
  constraints?: { min?: number; max?: number; values?: string[]; labels?: Record<string, string>; on_overflow?: string; max_length?: number };
  derived?: unknown;
  characters?: string[];
}

function fromDef(def: VarDef, id: string, label: string, group: VarInfo['group']): VarInfo {
  const c = def.constraints ?? {};
  return {
    id,
    label,
    group,
    type: def.type,
    ...(c.min !== undefined && { min: c.min }),
    ...(c.max !== undefined && { max: c.max }),
    ...(c.values && { values: c.values }),
    ...(c.labels && { labels: c.labels }),
    ...(c.on_overflow === 'reject' && { reject: true }),
    ...(typeof c.max_length === 'number' && { maxLength: c.max_length }),
    writable: def.derived === undefined,
  };
}

const list = (v: unknown): VarDef[] => (Array.isArray(v) ? (v as VarDef[]) : []);

/** Todas as variáveis que uma condição ou efeito desta cena pode citar. `sysLabel` traduz os nomes fixos do runtime. */
export function buildCatalog(doc: LogicalDocument, sceneId: string, sysLabel: (id: string) => string = (id) => id): VarInfo[] {
  const out: VarInfo[] = [];
  const vars = (doc.variables ?? {}) as { global?: unknown; character?: unknown };
  for (const d of list(vars.global)) out.push(fromDef(d, `global.${d.key}`, d.name ?? d.key, 'global'));
  const chars = Object.values(doc.characters ?? {}) as { id: string; key?: string; name?: string }[];
  for (const c of chars) {
    const key = c.key ?? c.id;
    for (const d of list(vars.character)) {
      if (d.characters && !d.characters.includes(c.id) && !d.characters.includes(key)) continue;
      out.push(fromDef(d, `character.${key}.${d.key}`, `${c.name ?? key}: ${d.name ?? d.key}`, 'character'));
    }
  }
  const scene = doc.scenes[sceneId] as { chapter?: string | null; variables?: unknown } | undefined;
  const chapter = scene?.chapter ? (doc.chapters[scene.chapter] as { variables?: unknown } | undefined) : undefined;
  for (const d of list(chapter?.variables)) out.push(fromDef(d, `chapter.${d.key}`, d.name ?? d.key, 'chapter'));
  for (const d of list(scene?.variables)) out.push(fromDef(d, `scene.${d.key}`, d.name ?? d.key, 'scene'));
  for (const [id, type] of SYS_FIXED) out.push({ id, label: sysLabel(id), group: 'sys', type, writable: false });
  return out;
}

/** Variáveis `sys.` que dependem de entidades do projeto: cenas jogadas, capítulos concluídos e finais vistos. */
export function entitySysVars(
  doc: LogicalDocument,
  label: { scenePlays: (title: string) => string; chapterDone: (title: string) => string; ending: (name: string) => string },
): VarInfo[] {
  const out: VarInfo[] = [];
  const scenes = Object.values(doc.scenes) as { id: string; title?: string; nodes?: Json[] }[];
  for (const s of scenes) out.push({ id: `sys.scenes.${s.id}.plays`, label: label.scenePlays(s.title ?? s.id), group: 'sys', type: 'integer', min: 0, writable: false });
  for (const c of Object.values(doc.chapters) as { id: string; title?: string }[])
    out.push({ id: `sys.chapters.${c.id}.completed`, label: label.chapterDone(c.title ?? c.id), group: 'sys', type: 'boolean', writable: false });
  const endings = new Set<string>();
  for (const s of scenes) for (const n of s.nodes ?? []) if (n.type === 'end' && typeof n.ending === 'string' && n.ending) endings.add(n.ending);
  for (const e of [...endings].sort()) out.push({ id: `sys.endings.${e}`, label: label.ending(e), group: 'sys', type: 'boolean', writable: false });
  return out;
}

const numeric = (t: VarType): boolean => t === 'integer' || t === 'number';
const textual = (t: VarType): boolean => t === 'string' || t === 'enum';
const sameType = (a: VarType, b: VarType): boolean => a === b || (numeric(a) && numeric(b)) || (textual(a) && textual(b));

/** Variáveis do mesmo tipo (`integer` e `number` contam como um só, Data Model §5.1). */
export const compatible = (vars: VarInfo[], type: VarType): VarInfo[] => vars.filter((v) => sameType(v.type, type));

/** Variável citada no JSON; se o projeto não a conhece (ex.: de plugin), vira uma entrada crua para não perder a referência. */
export function resolveVar(vars: VarInfo[], id: string, hint: VarType = 'string'): VarInfo {
  return vars.find((v) => v.id === id) ?? { id, label: id, group: 'other', type: hint, writable: !id.startsWith('sys.') };
}

export function literalType(v: unknown): VarType {
  return typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : 'string';
}

export function defaultFor(type: VarType, info?: VarInfo): boolean | number | string {
  if (type === 'boolean') return false;
  if (numeric(type)) return Math.min(Math.max(0, info?.min ?? 0), info?.max ?? Infinity);
  return type === 'enum' ? (info?.values?.[0] ?? '') : '';
}

/** Operadores oferecidos a cada tipo (Req §3.1). */
export function operatorsFor(type: VarType): string[] {
  switch (type) {
    case 'boolean':
      return ['equals', 'is_default'];
    case 'integer':
    case 'number':
      return ['equals', 'not_equals', 'greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal', 'in', 'not_in', 'is_default'];
    case 'enum':
      return ['equals', 'not_equals', 'in', 'not_in', 'is_default'];
    case 'string':
      return ['equals', 'not_equals', 'in', 'not_in', 'contains', 'is_default'];
  }
}

export const isListOp = (op: string): boolean => op === 'in' || op === 'not_in';

/** Comparação nova (ou ao trocar de variável/operador) com valor coerente; `is_default` não tem `value`. */
export function comparisonFor(info: VarInfo, operator: string): Json {
  if (operator === 'is_default') return { variable: info.id, operator };
  const base = defaultFor(info.type, info);
  return { variable: info.id, operator, value: isListOp(operator) ? [base] : base };
}

// ---- árvore de condição ----------------------------------------------------------------------

export type CondKind = 'comparison' | 'all' | 'any' | 'not' | 'event';

export function condKind(c: unknown): CondKind {
  const o = (c ?? {}) as Json;
  if ('all' in o) return 'all';
  if ('any' in o) return 'any';
  if ('not' in o) return 'not';
  if ('event_since_last_selection' in o) return 'event';
  return 'comparison';
}

/** Uma lista no campo `conditions` é "todas verdadeiras"; um objeto único é uma condição só. */
export const toItems = (v: unknown): Json[] => (v === undefined || v === null ? [] : Array.isArray(v) ? (v as Json[]) : [v as Json]);

/** Valor a gravar no campo: lista continua lista; objeto único continua objeto enquanto sobrar um só. */
export function fromItems(original: unknown, items: Json[]): Json[] | Json {
  return !Array.isArray(original) && original !== undefined && items.length === 1 ? (items[0] as Json) : items;
}

export const childrenOf = (c: Json): Json[] => (condKind(c) === 'not' ? [c.not as Json] : ((c.all ?? c.any ?? []) as Json[]));

/** Troca o tipo do grupo mantendo o conteúdo: `all` ↔ `any` levam os filhos; `not` embrulha o que houver. */
export function convertGroup(c: Json, to: 'all' | 'any' | 'not'): Json {
  const kids = childrenOf(c);
  if (to === 'not') return { not: kids.length === 1 ? (kids[0] as Json) : { all: kids } };
  if (condKind(c) === 'not') {
    const inner = c.not as Json;
    const k = condKind(inner);
    return { [to]: k === 'all' || k === 'any' ? childrenOf(inner) : [inner] };
  }
  return { [to]: kids };
}

export function withChildren(c: Json, kids: Json[]): Json {
  const k = condKind(c);
  return k === 'not' ? { not: kids[0] ?? { all: [] } } : { [k]: kids };
}

// ---- expressões de valor ---------------------------------------------------------------------

export type ExprKind = 'literal' | 'var' | 'fn' | 'if' | 'result';

export function exprKind(v: unknown): ExprKind {
  if (v === null || typeof v !== 'object') return 'literal';
  const o = v as Json;
  return 'var' in o ? 'var' : 'fn' in o ? 'fn' : 'if' in o ? 'if' : 'result' in o ? 'result' : 'literal';
}

export const FUNCTIONS = ['add', 'sub', 'mul', 'div', 'mod', 'min', 'max', 'clamp', 'round', 'floor', 'ceil', 'abs', 'concat', 'random_int'] as const;
export type FnName = (typeof FUNCTIONS)[number];

/** Aridade [mín, máx] de cada função (Data Model §6.1.1). */
export const FN_ARITY: Record<FnName, [number, number]> = {
  add: [2, 2], sub: [2, 2], mul: [2, 2], div: [2, 2], mod: [2, 2], min: [2, 8], max: [2, 8], clamp: [3, 3],
  round: [1, 1], floor: [1, 1], ceil: [1, 1], abs: [1, 1], concat: [1, 8], random_int: [2, 2],
};

/** Ajusta os argumentos ao trocar de função: corta o excesso e completa até o mínimo. */
export function fnArgs(name: FnName, current: unknown[]): unknown[] {
  const [min, max] = FN_ARITY[name];
  const args = current.slice(0, max);
  while (args.length < min) args.push(name === 'concat' ? '' : 0);
  return args;
}

export function newExpr(kind: ExprKind, expected: VarType | 'any', vars: VarInfo[]): unknown {
  switch (kind) {
    case 'literal':
      return defaultFor(expected === 'any' ? 'integer' : expected);
    case 'var':
      return { var: (expected === 'any' ? vars : compatible(vars, expected))[0]?.id ?? '' };
    case 'fn':
      return { fn: 'add', args: [0, 0] };
    case 'if':
      return { if: [], then: 0, else: 0 };
    case 'result':
      return { result: '' };
  }
}

// ---- efeitos ---------------------------------------------------------------------------------

export const EFFECT_OPS = ['set', 'add', 'subtract', 'multiply', 'toggle', 'reset'] as const;
export type EffectOp = (typeof EFFECT_OPS)[number];

export const opsForType = (type: VarType): EffectOp[] => (numeric(type) ? ['set', 'add', 'subtract', 'multiply', 'reset'] : type === 'boolean' ? ['set', 'toggle', 'reset'] : ['set', 'reset']);

export const needsValue = (op: string): boolean => op !== 'toggle' && op !== 'reset';

/** Efeito novo sobre a primeira variável gravável, já com valor do tipo certo. */
export function newEffect(vars: VarInfo[]): Json {
  const v = vars.find((x) => x.writable);
  return v ? { op: 'set', variable: v.id, value: defaultFor(v.type, v) } : { op: 'set', variable: '', value: 0 };
}

/** Ao trocar a variável ou a operação, ajusta `op` e `value` ao tipo novo (sem `value` quando a operação o proíbe). */
export function reshapeEffect(e: Json, patch: { variable?: VarInfo; op?: string }): Json {
  const info = patch.variable;
  let op = patch.op ?? (e.op as string);
  if (info && !opsForType(info.type).includes(op as EffectOp)) op = 'set';
  const next: Json = { op, variable: info?.id ?? e.variable };
  if (needsValue(op)) {
    const typeChanged = info !== undefined && exprKind(e.value) === 'literal' && !sameType(info.type, literalType(e.value));
    next.value = e.value !== undefined && !typeChanged ? e.value : defaultFor(info?.type ?? 'integer', info);
  }
  return next;
}
