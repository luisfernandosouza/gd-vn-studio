import type { Command, LogicalDocument, Operation } from '../document';
import { keyFromName } from '../characters/model';
import { uuidv7 } from '../project-manager/ids';
import { norm, parseScript, type ParsedScript, type ScriptItem, type TagKind } from './parse';
import { lab } from '../document/label';

type Json = Record<string, unknown>;

/** Personagem inexistente nos nós `show`/`hide` não vira personagem novo: o nó fica incompleto (Req §10). */
const MISSING_CHARACTER = '00000000-0000-7000-8000-000000000000';
const POSITIONS: Record<string, string> = {
  esquerda: 'left', left: 'left', direita: 'right', right: 'right', centro: 'center', meio: 'center', center: 'center', centre: 'center',
  'extrema esquerda': 'far_left', 'far left': 'far_left', 'extrema direita': 'far_right', 'far right': 'far_right',
};
const ALL = new Set(['todos', 'todas', 'tudo', 'all', '*']);
const STOP = new Set(['parar', 'para', 'stop', 'silencio', 'nenhuma', 'none']);

export interface ImportOptions {
  /** Capítulo das cenas novas (id) ou `null`. */
  chapter: string | null;
  /** Título das cenas sem `# título`. */
  defaultTitle: string;
  /** Nomes (normalizados) de falantes novos que a pessoa NÃO quer criar. */
  skipCharacters?: ReadonlySet<string>;
}

export interface NewCharacter {
  /** Nome como aparece no roteiro. */
  name: string;
  /** Nome normalizado, chave de `skipCharacters`. */
  norm: string;
  key: string;
  create: boolean;
}

export interface Unresolved {
  scene: string;
  row: number;
  reason: string;
}

export interface ImportPlan {
  operations: Operation[];
  sceneIds: string[];
  newCharacters: NewCharacter[];
  unresolved: Unresolved[];
  warnings: ParsedScript['warnings'];
  stepCount: number;
}

interface Alias {
  id: string;
  name: string;
  expressions: Record<string, string>;
}

const slug = (s: string, fallback: string): string => {
  const v = norm(s).replace(/ /g, '_');
  return /^[a-z]/.test(v) ? v.slice(0, 64) : `${fallback}_${v}`.slice(0, 64).replace(/_$/, '');
};

/** Assets (do tipo pedido) e cenários compostos cujo nome, caminho ou etiqueta casam com o texto. */
function findByName(doc: LogicalDocument, wanted: string, types: readonly string[], withSets: boolean): { kind: 'asset' | 'set'; id: string }[] | 'ambiguous' | null {
  const target = norm(wanted);
  if (!target) return null;
  const candidates: { kind: 'asset' | 'set'; id: string; names: string[] }[] = [];
  for (const [id, raw] of Object.entries(doc.assets ?? {})) {
    const a = raw as Json;
    if (!types.includes(String(a.type))) continue;
    const path = typeof a.path === 'string' ? a.path : '';
    const base = path.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
    const names = [id, id.split('/').pop() ?? id, base, ...(Array.isArray(a.tags) ? (a.tags as string[]) : [])].map(norm).filter(Boolean);
    candidates.push({ kind: 'asset', id, names });
  }
  if (withSets) for (const [id, s] of Object.entries(doc.sets ?? {})) candidates.push({ kind: 'set', id, names: [norm(id), norm(String((s as Json).title ?? ''))].filter(Boolean) });
  const exact = candidates.filter((c) => c.names.includes(target));
  const hits = exact.length ? exact : candidates.filter((c) => c.names.some((n) => ` ${n} `.includes(` ${target} `)));
  if (hits.length === 1) return [hits[0]!];
  return hits.length ? 'ambiguous' : null;
}

/** Transforma o texto lido em cenas, nós e personagens novos, tudo como operações JSON Patch (um passo de undo). */
export function planImport(doc: LogicalDocument, script: ParsedScript, options: ImportOptions): ImportPlan {
  const aliases = new Map<string, Alias>();
  const addAlias = (name: unknown, a: Alias): void => {
    if (typeof name === 'string' && norm(name)) aliases.set(norm(name), a);
  };
  for (const raw of Object.values(doc.characters ?? {})) {
    const c = raw as Json;
    const a: Alias = { id: String(c.id), name: String(c.name ?? c.key ?? c.id), expressions: (c.expressions as Record<string, string> | undefined) ?? {} };
    for (const n of [c.key, c.name, c.display_name, ...((c.renamed_from as string[] | undefined) ?? [])]) addAlias(n, a);
  }

  // falantes que ainda não existem: criados com confirmação (Req §10)
  const takenKeys = Object.values(doc.characters ?? {}).flatMap((c) => [String((c as Json).key), ...(((c as Json).renamed_from as string[] | undefined) ?? [])]);
  const newCharacters: NewCharacter[] = [];
  const records: Json[] = [];
  const speakers: string[] = [];
  for (const scene of script.scenes) for (const item of scene.items) if (item.kind === 'line' && item.speaker) speakers.push(item.speaker);
  for (const name of speakers) {
    const n = norm(name);
    if (!n || aliases.has(n) || newCharacters.some((c) => c.norm === n)) continue;
    const create = !options.skipCharacters?.has(n);
    const key = keyFromName(name, takenKeys);
    newCharacters.push({ name, norm: n, key, create });
    if (!create) continue;
    takenKeys.push(key);
    const id = uuidv7();
    records.push({ id, key, name });
    aliases.set(n, { id, name, expressions: {} });
  }

  const unresolved: Unresolved[] = [];
  const warnings = [...script.warnings];
  const operations: Operation[] = records.map((value) => ({ op: 'add', path: `/characters/${String(value.id)}`, value: value as never }));
  const sceneIds: string[] = [];
  let stepCount = 0;

  script.scenes.forEach((parsed, sceneIndex) => {
    const title = parsed.title ?? (script.scenes.length > 1 ? `${options.defaultTitle} ${sceneIndex + 1}` : options.defaultTitle);
    const nodes: Json[] = [];
    const push = (node: Json, row: number, reason?: string): void => {
      if (reason) {
        node.unresolved = { reason };
        unresolved.push({ scene: title, row, reason });
      }
      nodes.push(node);
    };
    const speaker = (name: string | undefined): string | undefined => (name ? aliases.get(norm(name))?.id : undefined);

    for (const item of parsed.items as ScriptItem[]) {
      if (item.kind === 'line') {
        const id = speaker(item.speaker);
        if (item.speaker && !id) push({ id: uuidv7(), type: 'line', text: item.text }, item.row, `Personagem '${item.speaker}' não foi criado`);
        else push(id ? { id: uuidv7(), type: 'line', speaker: id, text: item.text } : { id: uuidv7(), type: 'line', text: item.text }, item.row);
      } else if (item.kind === 'choice') {
        push({ id: uuidv7(), type: 'choice', options: item.options.map((text) => ({ id: uuidv7(), text })) }, item.row);
      } else {
        planTag(item.tag, item.arg, item.row, doc, aliases, push);
      }
    }
    if (!nodes.length) {
      warnings.push({ row: 0, text: title, reason: 'empty_scene' });
      return;
    }
    stepCount += nodes.length;
    const id = uuidv7();
    sceneIds.push(id);
    operations.push({ op: 'add', path: `/scenes/${id}`, value: { id, chapter: options.chapter, title, nodes } as never });
  });

  return { operations, sceneIds, newCharacters, unresolved, warnings, stepCount };
}

type Push = (node: Json, row: number, reason?: string) => void;

function planTag(tag: TagKind, arg: string, row: number, doc: LogicalDocument, aliases: Map<string, Alias>, push: Push): void {
  const id = uuidv7();
  if (tag === 'background') {
    const found = findByName(doc, arg, ['background'], true);
    if (found && found !== 'ambiguous') push({ id, type: 'background', [found[0]!.kind]: found[0]!.id }, row);
    else push({ id, type: 'background', asset: slug(arg, 'cenario') }, row, found === 'ambiguous' ? `Cenário '${arg}' é ambíguo: mais de um cenário combina` : `Cenário '${arg}' não encontrado`);
    return;
  }
  if (tag === 'music') {
    if (!arg || STOP.has(norm(arg))) {
      push({ id, type: 'audio', action: 'stop', channel: 'music' }, row);
      return;
    }
    const found = findByName(doc, arg, ['audio_music'], false);
    if (found && found !== 'ambiguous') push({ id, type: 'audio', action: 'play', channel: 'music', asset: found[0]!.id }, row);
    else push({ id, type: 'audio', action: 'play', channel: 'music', asset: slug(arg, 'musica') }, row, found === 'ambiguous' ? `Música '${arg}' é ambígua: mais de uma música combina` : `Música '${arg}' não encontrada`);
    return;
  }
  if (tag === 'hide') {
    const n = norm(arg);
    if (!n || ALL.has(n) || ALL.has(arg.trim())) {
      push({ id, type: 'hide', character: '*' }, row);
      return;
    }
    const who = aliases.get(n);
    if (who) push({ id, type: 'hide', character: who.id }, row);
    else push({ id, type: 'hide', character: MISSING_CHARACTER }, row, `Personagem '${arg}' não encontrado`);
    return;
  }
  // show: `Nome [expressão] [posição]`
  let words = arg.split(/\s+/).filter(Boolean);
  let position: string | number | undefined;
  const lastTwo = norm(words.slice(-2).join(' '));
  const last = norm(words[words.length - 1] ?? '');
  const asNumber = Number((words[words.length - 1] ?? '').replace(',', '.'));
  if (POSITIONS[lastTwo] && words.length > 2) {
    position = POSITIONS[lastTwo];
    words = words.slice(0, -2);
  } else if (POSITIONS[last] && words.length > 1) {
    position = POSITIONS[last];
    words = words.slice(0, -1);
  } else if (words.length > 1 && /^\d*[.,]?\d+$/.test(words[words.length - 1]!) && asNumber >= 0 && asNumber <= 1) {
    position = asNumber;
    words = words.slice(0, -1);
  }
  let who: Alias | undefined;
  let used = 0;
  for (let n = words.length; n >= 1 && !who; n--) {
    who = aliases.get(norm(words.slice(0, n).join(' ')));
    used = n;
  }
  const expression = norm(words.slice(who ? used : 1).join(' ')).replace(/ /g, '_');
  const node: Json = { id, type: 'show', character: who?.id ?? MISSING_CHARACTER };
  if (position !== undefined) node.position = position;
  let reason: string | undefined;
  if (!who) reason = `Personagem '${words[0] ?? arg}' não encontrado`;
  else if (expression) {
    if (who.expressions[expression] !== undefined) node.expression = expression;
    else reason = `Expressão '${words.slice(used).join(' ')}' não encontrada em ${who.name}`;
  }
  push(node, row, reason);
}

export interface ImportArgs {
  script: ParsedScript;
  options: ImportOptions;
}

/** Comando de importação: cria os personagens confirmados e as cenas num único passo de undo. */
export const importScript: Command<ImportArgs> = {
  id: 'scene.import_script',
  label: lab('import_script'),
  build: (doc, a) => planImport(doc, structuredClone(a.script), a.options).operations,
};

export { parseScript };
