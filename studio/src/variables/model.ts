import type { Command, LogicalDocument, Operation } from '../document';
import { formatPointer, VNError } from '../document';
import { ID_PATTERN, slugify, uniqueName } from '../project-manager/ids';
import { lab } from '../document/label';

/**
 * Modelo puro do Gerenciador de variáveis (M6-07; Data Model §4 e §12; Req §2 e §5). Lista as variáveis
 * por escopo, acha onde cada uma é usada e monta os comandos de criar, editar, apagar e "Renomear em
 * todo o projeto". Tudo vira JSON Patch sobre o documento lógico (M6-02): o renomear é uma única edição,
 * então é um único passo de undo, e grava a chave antiga em `renamed_from`.
 */
type Json = Record<string, unknown>;

export type VariableScope = 'global' | 'character' | 'chapter' | 'scene' | 'plugin';
export const VARIABLE_SCOPES: readonly VariableScope[] = ['global', 'character', 'chapter', 'scene', 'plugin'];
export const VARIABLE_TYPES = ['boolean', 'integer', 'number', 'string', 'enum'] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

/** Variáveis declaradas num plugin (`plugin.json → variables`); só leitura no Studio (Req §5). */
export interface PluginVariables {
  pluginId: string;
  namespace: string;
  pluginName: string;
  variables: Json[];
  /** Nome traduzido por `plugin_locales` (`variable/<key>/name`), por chave. */
  names?: Record<string, string>;
}

export interface VariableEntry {
  /** Identifica a linha: escopo, dono e chave. */
  rowId: string;
  scope: VariableScope;
  key: string;
  def: Json;
  /** Capítulo ou cena dono (`chapter`/`scene`). */
  ownerId?: string;
  ownerTitle?: string;
  /** Ponteiro da definição no documento (com índice); vazio nas variáveis de plugin. */
  pointer: string;
  readOnly: boolean;
  plugin?: { id: string; namespace: string; name: string };
  /** Referências qualificadas: uma, ou uma por personagem nos modelos de personagem. */
  refs: string[];
}

const asList = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Chave do personagem (`key`, ou o id quando o arquivo ainda não tem). */
export const characterKey = (c: Json): string => str(c.key) || str(c.id);

/** Personagens a que um modelo de variável de personagem se aplica (`characters` restringe; ausente = todos). */
export function templateCharacters(doc: LogicalDocument, def: Json): Json[] {
  const all = Object.values(doc.characters) as Json[];
  const only = Array.isArray(def.characters) ? (def.characters as string[]) : null;
  return only ? all.filter((c) => only.includes(characterKey(c)) || only.includes(str(c.id))) : all;
}

export function listVariables(doc: LogicalDocument, plugins: readonly PluginVariables[] = []): VariableEntry[] {
  const out: VariableEntry[] = [];
  const vars = (doc.variables ?? {}) as Json;
  asList(vars.global).forEach((def, i) =>
    out.push({ rowId: `global/${str(def.key)}`, scope: 'global', key: str(def.key), def, pointer: `/variables/global/${i}`, readOnly: false, refs: [`global.${str(def.key)}`] }),
  );
  asList(vars.character).forEach((def, i) =>
    out.push({
      rowId: `character/${str(def.key)}`,
      scope: 'character',
      key: str(def.key),
      def,
      pointer: `/variables/character/${i}`,
      readOnly: false,
      refs: templateCharacters(doc, def).map((c) => `character.${characterKey(c)}.${str(def.key)}`),
    }),
  );
  for (const chapter of Object.values(doc.chapters) as Json[]) {
    asList(chapter.variables).forEach((def, i) =>
      out.push({
        rowId: `chapter/${str(chapter.id)}/${str(def.key)}`,
        scope: 'chapter',
        key: str(def.key),
        def,
        ownerId: str(chapter.id),
        ownerTitle: str(chapter.title) || str(chapter.id),
        pointer: `/chapters/${str(chapter.id)}/variables/${i}`,
        readOnly: false,
        refs: [`chapter.${str(def.key)}`],
      }),
    );
  }
  for (const scene of Object.values(doc.scenes) as Json[]) {
    asList(scene.variables).forEach((def, i) =>
      out.push({
        rowId: `scene/${str(scene.id)}/${str(def.key)}`,
        scope: 'scene',
        key: str(def.key),
        def,
        ownerId: str(scene.id),
        ownerTitle: str(scene.title) || str(scene.id),
        pointer: `/scenes/${str(scene.id)}/variables/${i}`,
        readOnly: false,
        refs: [`scene.${str(def.key)}`],
      }),
    );
  }
  for (const p of plugins) {
    for (const def of p.variables) {
      out.push({
        rowId: `plugin/${p.namespace}/${str(def.key)}`,
        scope: 'plugin',
        key: str(def.key),
        def: p.names?.[str(def.key)] ? { ...def, name: p.names[str(def.key)] } : def,
        pointer: '',
        readOnly: true,
        plugin: { id: p.pluginId, namespace: p.namespace, name: p.pluginName },
        refs: [`plugin.${p.namespace}.${str(def.key)}`],
      });
    }
  }
  return out;
}

/** Nome mostrado ao autor: `name`, ou a chave quando o autor não deu nome. */
export const displayName = (e: VariableEntry): string => str(e.def.name) || e.key;

/** A variável tem `derived`: é calculada e não pode ser escrita (Data Model §4.5). */
export const isDerived = (e: VariableEntry): boolean => e.def.derived !== undefined;

// ---- onde a variável é usada ------------------------------------------------------------------------

export type UseSection = 'scenes' | 'chapters' | 'ui' | 'sets' | 'characters' | 'variables' | 'plugins' | 'locales' | 'project';

export interface Hit {
  section: UseSection;
  /** Cena, capítulo, tela, cenário, personagem, plugin ou idioma; vazio em `project`. */
  entityId: string;
  /** Caminho dentro do documento lógico (strings e índices). */
  pointer: (string | number)[];
  /** `field`: o valor inteiro é a referência. `text`: a referência está dentro de `{…}` num texto. */
  mode: 'field' | 'text';
  value: string;
}

const REF_KEYS = new Set(['variable', 'var']);
/** Dentro destes campos, qualquer texto igual a uma referência é uma referência (config e parâmetros de plugin). */
const EXACT_KEYS = new Set(['params', 'config', 'grants']);
const REF_TEXT = /^[a-z][a-z0-9_]*(\.[a-z0-9_*-]+)+$/;

/** As referências `{…}` de um texto de jogo, ignorando as chaves literais `{{` e `}}` (Data Model §9). */
export function interpolations(text: string): { start: number; end: number; ref: string }[] {
  const out: { start: number; end: number; ref: string }[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if ((c === '{' || c === '}') && text[i + 1] === c) {
      i += 2;
      continue;
    }
    if (c === '{') {
      const close = text.indexOf('}', i + 1);
      if (close > 0) {
        const ref = text.slice(i + 1, close);
        if (REF_TEXT.test(ref)) out.push({ start: i, end: close + 1, ref });
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return out;
}

export function rewriteText(text: string, map: ReadonlyMap<string, string>): string {
  let out = text;
  for (const m of interpolations(text).reverse()) {
    const to = map.get(m.ref);
    if (to !== undefined) out = `${out.slice(0, m.start)}{${to}}${out.slice(m.end)}`;
  }
  return out;
}

export interface ScanOptions {
  /** Só estas seções (padrão: todas). */
  sections?: readonly UseSection[];
  /** Restringe cenas (e as traduções delas) a estes ids. */
  scenes?: ReadonlySet<string>;
  /** Restringe capítulos a estes ids. */
  chapters?: ReadonlySet<string>;
}

const ALL_SECTIONS: readonly UseSection[] = ['scenes', 'chapters', 'ui', 'sets', 'characters', 'variables', 'plugins', 'locales', 'project'];

/** Todos os pontos do projeto que citam uma das referências de `wanted` (condição, efeito, expressão ou texto). */
export function findHits(doc: LogicalDocument, wanted: ReadonlySet<string>, opts: ScanOptions = {}): Hit[] {
  const hits: Hit[] = [];
  const sections = opts.sections ?? ALL_SECTIONS;
  const walk = (section: UseSection, entityId: string, value: unknown, pointer: (string | number)[], exact: boolean): void => {
    if (typeof value === 'string') {
      if (exact && wanted.has(value)) hits.push({ section, entityId, pointer, mode: 'field', value });
      else if (value.includes('{') && interpolations(value).some((m) => wanted.has(m.ref))) hits.push({ section, entityId, pointer, mode: 'text', value });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(section, entityId, v, [...pointer, i], exact));
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    for (const [k, v] of Object.entries(value)) {
      if (REF_KEYS.has(k) && typeof v === 'string') {
        if (wanted.has(v)) hits.push({ section, entityId, pointer: [...pointer, k], mode: 'field', value: v });
        continue;
      }
      walk(section, entityId, v, [...pointer, k], exact || EXACT_KEYS.has(k));
    }
  };
  for (const section of sections) {
    if (section === 'project') {
      walk('project', '', doc.project, ['project'], false);
    } else if (section === 'variables') {
      for (const [scope, list] of Object.entries(doc.variables)) walk('variables', scope, list, ['variables', scope], false);
    } else if (section === 'locales') {
      for (const [lang, entries] of Object.entries(doc.locales)) {
        for (const [path, value] of Object.entries(entries)) {
          if (opts.scenes && !opts.scenes.has(path.split('/')[0] ?? '')) continue;
          walk('locales', lang, value, ['locales', lang, path], false);
        }
      }
    } else {
      const map = doc[section] as Record<string, unknown>;
      for (const [id, entity] of Object.entries(map)) {
        if (section === 'scenes' && opts.scenes && !opts.scenes.has(id)) continue;
        if (section === 'chapters' && opts.chapters && !opts.chapters.has(id)) continue;
        walk(section, id, entity, [section, id], section === 'plugins');
      }
    }
  }
  return hits;
}

/** Onde a renomeação enxerga a variável: capítulo e cena só valem dentro do próprio capítulo ou cena. */
function scanFor(doc: LogicalDocument, e: VariableEntry): { wanted: Map<string, string | undefined>; opts: ScanOptions } {
  const wanted = new Map<string, string | undefined>(e.refs.map((r) => [r, undefined]));
  if (e.scope === 'scene') return { wanted, opts: { sections: ['scenes', 'locales'], scenes: new Set([e.ownerId ?? '']) } };
  if (e.scope === 'chapter') {
    const scenes = new Set((Object.values(doc.scenes) as Json[]).filter((s) => s.chapter === e.ownerId).map((s) => str(s.id)));
    return { wanted, opts: { sections: ['scenes', 'chapters', 'locales'], scenes, chapters: new Set([e.ownerId ?? '']) } };
  }
  if (e.scope === 'character') wanted.set(`character.*.${e.key}`, undefined);
  return { wanted, opts: {} };
}

/** A própria definição da variável não conta como uso dela. */
const insideOwnDefinition = (h: Hit, e: VariableEntry): boolean => h.section === 'variables' && (formatPointer(h.pointer) + '/').startsWith(`${e.pointer}/`);

export function usesOf(doc: LogicalDocument, e: VariableEntry): Hit[] {
  if (e.readOnly && e.scope !== 'plugin') return [];
  const { wanted, opts } = scanFor(doc, e);
  const hits = findHits(doc, new Set(wanted.keys()), opts);
  return hits.filter((h) => !insideOwnDefinition(h, e));
}

/** Um uso para o autor: onde é e para onde "Ir até lá" leva. */
export interface Usage {
  section: UseSection;
  entityId: string;
  entityTitle: string;
  /** Passo da cena, quando o uso está num nó. */
  nodeId?: string;
  /** 1, 2, 3…: posição do passo na cena. */
  nodeNumber?: number;
  count: number;
}

export function describeUses(doc: LogicalDocument, hits: readonly Hit[]): Usage[] {
  const out = new Map<string, Usage>();
  for (const h of hits) {
    let title = h.entityId;
    let nodeId: string | undefined;
    let nodeNumber: number | undefined;
    if (h.section === 'scenes' || h.section === 'chapters' || h.section === 'characters') {
      const e = (doc[h.section] as Record<string, Json>)[h.entityId];
      title = str(e?.title) || str(e?.name) || h.entityId;
      if (h.section === 'scenes' && h.pointer[2] === 'nodes' && typeof h.pointer[3] === 'number') {
        const node = asList(e?.nodes)[h.pointer[3]];
        nodeId = str(node?.id) || undefined;
        nodeNumber = h.pointer[3] + 1;
      }
    }
    const key = `${h.section}/${h.entityId}/${nodeId ?? ''}`;
    const prev = out.get(key);
    if (prev) prev.count++;
    else out.set(key, { section: h.section, entityId: h.entityId, entityTitle: title, nodeId, nodeNumber, count: 1 });
  }
  return [...out.values()];
}

// ---- validações de chave ------------------------------------------------------------------------------

export type KeyProblem = 'invalid' | 'taken' | 'same';

/** `null` quando `key` serve para nome da variável `e` (padrão do Data Model e única dentro do escopo). */
export function checkKey(doc: LogicalDocument, e: Pick<VariableEntry, 'scope' | 'ownerId' | 'key' | 'rowId'>, key: string): KeyProblem | null {
  if (!ID_PATTERN.test(key)) return 'invalid';
  if (key === e.key) return 'same';
  const taken = listVariables(doc).some((o) => o.scope === e.scope && o.ownerId === e.ownerId && o.key === key && o.rowId !== e.rowId);
  return taken ? 'taken' : null;
}

/** Chave sugerida para um nome novo (Req §2): sem acento, minúsculas, `_`; sufixo numérico se já existe. */
export function suggestKey(doc: LogicalDocument, scope: VariableScope, ownerId: string | undefined, name: string): string {
  const taken = listVariables(doc)
    .filter((o) => o.scope === scope && o.ownerId === ownerId)
    .map((o) => o.key);
  return uniqueName(slugify(name, 'variavel'), taken);
}

// ---- comandos ----------------------------------------------------------------------------------------

const defsPath = (scope: Exclude<VariableScope, 'plugin'>, ownerId?: string): string =>
  scope === 'global' || scope === 'character' ? `/variables/${scope}` : `/${scope === 'chapter' ? 'chapters' : 'scenes'}/${ownerId}/variables`;

const findEntry = (doc: LogicalDocument, rowId: string): VariableEntry => {
  const e = listVariables(doc).find((x) => x.rowId === rowId);
  if (!e) throw new VNError('NOT_FOUND', `Variável não existe: ${rowId}.`);
  return e;
};

export interface CreateVariableArgs {
  scope: Exclude<VariableScope, 'plugin'>;
  ownerId?: string;
  def: Json;
}

export const createVariable: Command<CreateVariableArgs> = {
  id: 'variable.create',
  label: lab('var_create'),
  build(doc, a) {
    const key = str(a.def.key);
    if (!ID_PATTERN.test(key)) throw new VNError('INVALID_PATCH', `Chave inválida: ${key}.`);
    if (listVariables(doc).some((o) => o.scope === a.scope && o.ownerId === a.ownerId && o.key === key)) throw new VNError('INVALID_PATCH', `A chave ${key} já existe neste escopo.`);
    if (a.scope !== 'global' && a.scope !== 'character' && !(a.ownerId && (a.scope === 'chapter' ? doc.chapters[a.ownerId] : doc.scenes[a.ownerId])))
      throw new VNError('NOT_FOUND', 'O capítulo ou a cena da variável não existe.');
    const base = defsPath(a.scope, a.ownerId);
    const exists = a.scope === 'global' || a.scope === 'character' ? Array.isArray((doc.variables as Json)[a.scope]) : Array.isArray(((a.scope === 'chapter' ? doc.chapters : doc.scenes)[a.ownerId as string] as Json).variables);
    return [exists ? { op: 'add', path: `${base}/-`, value: a.def } : { op: 'add', path: base, value: [a.def] }];
  },
};

export interface UpdateVariableArgs {
  rowId: string;
  /** Campos a gravar; `undefined` apaga o campo. */
  set: Json;
}

/** Edita campos da definição (nome, descrição, padrão, persistência, limites, acesso). A chave não muda aqui. */
export const updateVariable: Command<UpdateVariableArgs> = {
  id: 'variable.update',
  label: (a) => lab('var_edit', { row: a.rowId.split('/').pop() ?? '' }),
  build(doc, a) {
    const e = findEntry(doc, a.rowId);
    if (e.readOnly) throw new VNError('FORBIDDEN_PATH', 'Variáveis de plugin são somente leitura.');
    if ('key' in a.set) throw new VNError('INVALID_PATCH', 'A chave só muda por "Renomear em todo o projeto".');
    const next: Json = { ...e.def };
    for (const [k, v] of Object.entries(a.set)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    return [{ op: 'replace', path: e.pointer, value: next }];
  },
};

export interface DeleteVariableArgs {
  rowId: string;
}

/** Apaga a definição. Quem chama confere antes os usos: apagar uma variável usada deixa R005 no projeto. */
export const deleteVariable: Command<DeleteVariableArgs> = {
  id: 'variable.delete',
  label: lab('var_delete'),
  build(doc, a) {
    const e = findEntry(doc, a.rowId);
    if (e.readOnly) throw new VNError('FORBIDDEN_PATH', 'Variáveis de plugin são somente leitura.');
    const ops: Operation[] = [{ op: 'remove', path: e.pointer }];
    if (e.scope === 'character') {
      for (const c of templateCharacters(doc, e.def)) {
        if (c.initial_values && typeof c.initial_values === 'object' && Object.hasOwn(c.initial_values, e.key)) ops.push({ op: 'remove', path: `/characters/${str(c.id)}/initial_values/${e.key}` });
      }
    }
    return ops;
  },
};

export interface RenameVariableArgs {
  rowId: string;
  newKey: string;
}

/**
 * "Renomear em todo o projeto" (Req §2). Troca a chave, todas as referências (condições, efeitos,
 * expressões, textos com `{…}`, traduções, configuração de plugin) e os `initial_values` dos personagens, e
 * grava a chave antiga em `renamed_from` (Data Model §12), tudo na mesma edição: um passo de undo.
 */
export const renameVariable: Command<RenameVariableArgs> = {
  id: 'variable.rename',
  label: (a) => lab('var_rename', { key: a.newKey }),
  build(doc, a) {
    const e = findEntry(doc, a.rowId);
    if (e.readOnly) throw new VNError('FORBIDDEN_PATH', 'Variáveis de plugin são somente leitura.');
    const problem = checkKey(doc, e, a.newKey);
    if (problem === 'invalid') throw new VNError('INVALID_PATCH', `Chave inválida: ${a.newKey}.`);
    if (problem === 'taken') throw new VNError('INVALID_PATCH', `A chave ${a.newKey} já existe neste escopo.`);
    if (problem === 'same') return [];

    const map = new Map<string, string>();
    for (const old of e.refs) map.set(old, old.slice(0, old.length - e.key.length) + a.newKey);
    if (e.scope === 'character') map.set(`character.*.${e.key}`, `character.*.${a.newKey}`);
    const { opts } = scanFor(doc, e);
    const ops: Operation[] = [];
    for (const h of findHits(doc, new Set(map.keys()), opts)) {
      if (insideOwnDefinition(h, e)) continue;
      const value = h.mode === 'field' ? (map.get(h.value) as string) : rewriteText(h.value, map);
      ops.push({ op: 'replace', path: formatPointer(h.pointer), value });
    }
    if (e.scope === 'character') {
      for (const c of templateCharacters(doc, e.def)) {
        const initial = c.initial_values as Json | undefined;
        if (initial && Object.hasOwn(initial, e.key)) ops.push({ op: 'move', from: `/characters/${str(c.id)}/initial_values/${e.key}`, path: `/characters/${str(c.id)}/initial_values/${a.newKey}` });
      }
    }
    const before = Array.isArray(e.def.renamed_from) ? (e.def.renamed_from as string[]) : [];
    const aliases = [...before.filter((k) => k !== a.newKey && k !== e.key), e.key];
    ops.push({ op: 'replace', path: `${e.pointer}/key`, value: a.newKey });
    ops.push(Object.hasOwn(e.def, 'renamed_from') ? { op: 'replace', path: `${e.pointer}/renamed_from`, value: aliases } : { op: 'add', path: `${e.pointer}/renamed_from`, value: aliases });
    return ops;
  },
};

/** `character.*.affection` casa com `character.alice.affection`; cada `*` vale um segmento. */
const matchesGrant = (pattern: string, ref: string): boolean => {
  const p = pattern.split('.');
  const r = ref.split('.');
  return p.length === r.length && p.every((seg, i) => seg === '*' || seg === r[i]);
};

/** Variáveis do projeto que plugins podem ler ou alterar, pelas concessões em `plugins.json` (Req §5, selo inverso). */
export function pluginAccess(doc: LogicalDocument, e: VariableEntry): { pluginId: string; mode: 'read' | 'write' }[] {
  if (e.readOnly) return [];
  const match = (pattern: string): boolean => e.refs.some((r) => matchesGrant(pattern, r));
  const out: { pluginId: string; mode: 'read' | 'write' }[] = [];
  for (const [pluginId, cfg] of Object.entries(doc.plugins) as [string, Json][]) {
    const vars = ((cfg.grants as Json | undefined)?.variables ?? {}) as { read?: string[]; write?: string[] };
    if ((vars.write ?? []).some(match)) out.push({ pluginId, mode: 'write' });
    else if ((vars.read ?? []).some(match)) out.push({ pluginId, mode: 'read' });
  }
  return out;
}
