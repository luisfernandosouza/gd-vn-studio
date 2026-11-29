import type { Command, LogicalDocument, Operation } from '../document';
import { VNError } from '../document';
import { ID_PATTERN, slugify, uniqueName, uuidv7 } from '../project-manager/ids';

/**
 * Modelo do gerenciador de personagens (M6-08; Data Model §3, Req §2). Cada ação vira operações JSON
 * Patch sobre `characters` do documento lógico (M6-02): um passo de undo e salvamento contínuo.
 *
 * `key` nasce do nome, é editável só enquanto nenhuma variável do personagem foi usada e depois fica
 * fixa, mesmo que o nome mude. Trocar uma key já usada é o comando "Renomear em todo o projeto".
 */
export interface CharacterRecord {
  id: string;
  key: string;
  name: string;
  display_name?: string;
  color?: string;
  expressions?: Record<string, string>;
  default_expression?: string;
  initial_values?: Record<string, string | number | boolean>;
  renamed_from?: string[];
  [field: string]: unknown;
}

export const charactersOf = (doc: LogicalDocument): CharacterRecord[] => Object.values(doc.characters) as unknown as CharacterRecord[];

const need = (doc: LogicalDocument, id: string): CharacterRecord => {
  const c = doc.characters[id] as unknown as CharacterRecord | undefined;
  if (!c) throw new VNError('NOT_FOUND', `/characters/${id}: personagem não existe.`);
  return c;
};
const ptr = (id: string, ...rest: string[]): string => ['', 'characters', id, ...rest].join('/');

/** `key` proposta pelo nome (Req §2): sem acento, minúsculas, `_`, sufixo numérico se já existir. */
export function keyFromName(name: string, taken: Iterable<string>): string {
  return uniqueName(slugify(name, 'personagem'), taken);
}

/** Mensagem de erro de uma key digitada à mão, ou `null` se serve. `own` é a key atual do personagem. */
export function validateKey(key: string, doc: LogicalDocument, own?: string): string | null {
  if (!ID_PATTERN.test(key)) return 'Use letras minúsculas, números e _, começando por letra (até 64).';
  if (key !== own && charactersOf(doc).some((c) => c.key === key || c.renamed_from?.includes(key))) return 'Já existe um personagem com este nome interno.';
  return null;
}

export function validateExpressionId(id: string, existing: readonly string[]): string | null {
  if (!ID_PATTERN.test(id)) return 'Use letras minúsculas, números e _, começando por letra.';
  if (existing.includes(id)) return 'Esta expressão já existe.';
  return null;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A key já foi usada? Procura `character.<key>.` em qualquer texto de cenas, capítulos, telas, sets,
 * projeto e plugins (condições, efeitos, interpolação) e nas variáveis derivadas. Enquanto não houver,
 * a key ainda é editável.
 */
export function keyInUse(doc: LogicalDocument, key: string): boolean {
  const re = new RegExp(`(^|[^a-z0-9_])character\\.${escapeRe(key)}\\.`);
  const scan = (v: unknown): boolean => {
    if (typeof v === 'string') return re.test(v);
    if (Array.isArray(v)) return v.some(scan);
    if (v && typeof v === 'object') return Object.values(v).some(scan);
    return false;
  };
  return [doc.scenes, doc.chapters, doc.ui, doc.sets, doc.project, doc.plugins, doc.variables].some(scan);
}

/** O personagem aparece em alguma cena (`speaker`, `show`, ids em listas)? Procura o UUID. */
export function characterReferences(doc: LogicalDocument, id: string): number {
  let count = 0;
  const scan = (v: unknown): void => {
    if (v === id) count++;
    else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === 'object') Object.values(v).forEach(scan);
  };
  scan(doc.scenes);
  scan(doc.chapters);
  scan(doc.variables);
  return count;
}

export interface CreateCharacterArgs {
  name: string;
  /** Opcional: a key já editada pela pessoa; sem ela, vem do nome. */
  key?: string;
  id?: string;
  color?: string;
}

export const createCharacter: Command<CreateCharacterArgs> = {
  id: 'characters.create',
  label: (a) => `Criar personagem ${a.name}`,
  build(doc, a) {
    const name = a.name.trim();
    if (!name) throw new VNError('VALIDATION_FAILED', 'O personagem precisa de um nome.');
    const taken = charactersOf(doc).flatMap((c) => [c.key, ...(c.renamed_from ?? [])]);
    const key = a.key ? a.key : keyFromName(name, taken);
    const problem = validateKey(key, doc);
    if (problem) throw new VNError('VALIDATION_FAILED', problem);
    const id = a.id ?? uuidv7();
    const value: CharacterRecord = { id, key, name };
    if (a.color) value.color = a.color;
    return [{ op: 'add', path: ptr(id), value: value as never }];
  },
};

export const deleteCharacter: Command<{ id: string }> = {
  id: 'characters.delete',
  label: (a) => `Excluir personagem ${a.id}`,
  build(doc, a) {
    need(doc, a.id);
    if (characterReferences(doc, a.id) > 0) throw new VNError('VALIDATION_FAILED', 'O personagem aparece em cenas; tire-o de lá antes de excluir.');
    return [{ op: 'remove', path: ptr(a.id) }];
  },
};

/** Grava (ou apaga, com `undefined`) um campo simples: name, display_name, color. */
export const setCharacterField: Command<{ id: string; field: 'name' | 'display_name' | 'color'; value: string | undefined }> = {
  id: 'characters.field.set',
  label: (a) => `Alterar ${a.field} do personagem`,
  build(doc, a) {
    const rec = need(doc, a.id);
    if (a.field === 'name' && !a.value?.trim()) throw new VNError('VALIDATION_FAILED', 'O personagem precisa de um nome.');
    if (a.field === 'color' && a.value && !/^#[0-9a-fA-F]{6}$/.test(a.value)) throw new VNError('VALIDATION_FAILED', 'Cor no formato #rrggbb.');
    const path = ptr(a.id, a.field);
    if (a.value === undefined || a.value === '') return a.field in rec ? [{ op: 'remove', path }] : [];
    return [{ op: 'add', path, value: a.value }];
  },
};

/** Muda a key. Só vale enquanto ela não foi usada; depois, o caminho é "Renomear em todo o projeto". */
export const setCharacterKey: Command<{ id: string; key: string }> = {
  id: 'characters.key.set',
  label: () => 'Alterar nome interno do personagem',
  build(doc, a) {
    const rec = need(doc, a.id);
    if (a.key === rec.key) return [];
    if (keyInUse(doc, rec.key)) throw new VNError('VALIDATION_FAILED', 'O nome interno já é usado em variáveis e não pode mudar aqui.');
    const problem = validateKey(a.key, doc, rec.key);
    if (problem) throw new VNError('VALIDATION_FAILED', problem);
    return [{ op: 'add', path: ptr(a.id, 'key'), value: a.key }];
  },
};

/** Acrescenta (ou troca o asset de) uma expressão; a primeira vira a padrão. */
export const setExpression: Command<{ id: string; expression: string; asset: string }> = {
  id: 'characters.expression.set',
  label: (a) => `Expressão ${a.expression}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    if (!ID_PATTERN.test(a.expression)) throw new VNError('VALIDATION_FAILED', 'Nome de expressão inválido.');
    const ops: Operation[] = [];
    if (!rec.expressions) ops.push({ op: 'add', path: ptr(a.id, 'expressions'), value: {} });
    ops.push({ op: 'add', path: ptr(a.id, 'expressions', a.expression), value: a.asset });
    if (!rec.default_expression && !rec.expressions) ops.push({ op: 'add', path: ptr(a.id, 'default_expression'), value: a.expression });
    return ops;
  },
};

/** Tira uma expressão; se era a padrão, a padrão passa para a primeira que sobrar (ou some). */
export const removeExpression: Command<{ id: string; expression: string }> = {
  id: 'characters.expression.remove',
  label: (a) => `Tirar expressão ${a.expression}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    const exprs = rec.expressions ?? {};
    if (!(a.expression in exprs)) return [];
    const rest = Object.keys(exprs).filter((k) => k !== a.expression);
    const ops: Operation[] = rest.length ? [{ op: 'remove', path: ptr(a.id, 'expressions', a.expression) }] : [{ op: 'remove', path: ptr(a.id, 'expressions') }];
    if (rec.default_expression === a.expression) {
      ops.push(rest[0] ? { op: 'add', path: ptr(a.id, 'default_expression'), value: rest[0] } : { op: 'remove', path: ptr(a.id, 'default_expression') });
    }
    return ops;
  },
};

export const setDefaultExpression: Command<{ id: string; expression: string }> = {
  id: 'characters.expression.default',
  label: (a) => `Expressão padrão ${a.expression}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    if (!rec.expressions || !(a.expression in rec.expressions)) throw new VNError('VALIDATION_FAILED', 'A expressão padrão precisa existir no personagem.');
    return [{ op: 'add', path: ptr(a.id, 'default_expression'), value: a.expression }];
  },
};

/** Valor inicial de uma variável de personagem só para este personagem; `undefined` volta ao padrão. */
export const setInitialValue: Command<{ id: string; variable: string; value: string | number | boolean | undefined }> = {
  id: 'characters.initial.set',
  label: (a) => `Valor inicial de ${a.variable}`,
  build(doc, a) {
    const rec = need(doc, a.id);
    const has = rec.initial_values && a.variable in rec.initial_values;
    if (a.value === undefined) {
      if (!has) return [];
      return Object.keys(rec.initial_values ?? {}).length === 1 ? [{ op: 'remove', path: ptr(a.id, 'initial_values') }] : [{ op: 'remove', path: ptr(a.id, 'initial_values', a.variable) }];
    }
    const ops: Operation[] = [];
    if (!rec.initial_values) ops.push({ op: 'add', path: ptr(a.id, 'initial_values'), value: {} });
    ops.push({ op: 'add', path: ptr(a.id, 'initial_values', a.variable), value: a.value });
    return ops;
  },
};

/** Variáveis de personagem declaradas (`variables.json → character`). */
export interface CharacterVariable {
  key: string;
  name?: string;
  type: string;
  default?: unknown;
}
export const characterVariables = (doc: LogicalDocument): CharacterVariable[] => (doc.variables.character ?? []) as CharacterVariable[];

/** Assets de sprite disponíveis para expressões. */
export const spriteAssets = (doc: LogicalDocument): string[] =>
  Object.entries(doc.assets as Record<string, { type?: string }>)
    .filter(([, a]) => a.type === 'sprite')
    .map(([id]) => id)
    .sort();
