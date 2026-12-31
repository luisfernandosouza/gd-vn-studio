import type { Command, LogicalDocument, Operation } from '../document';
import { VNError } from '../document';
import type { Json } from '../scene-editor/nodes';
import { PRESETS, type PresetId, type Scheduling } from './model';
import { fieldLab, lab } from '../document/label';
import { linksBrokenByMove, linksTo, localeOps, sceneTitle, unlinkOps } from '../story/links';
import { applyPatch, withTests } from '../document/patch';
import { compareScenes, orderedChapterIds } from '../story/structure';

/**
 * Comandos do gerenciador de capítulos e cenas (M6-04). Como os do editor de cenas, devolvem JSON Patch
 * sobre o documento lógico: cada ação é um passo de undo e entra no salvamento contínuo.
 */
const chapterOf = (doc: LogicalDocument, id: string): Json => {
  const c = doc.chapters[id];
  if (!c) throw new VNError('NOT_FOUND', `/chapters/${id}: capítulo não existe.`);
  return c;
};
const sceneOf = (doc: LogicalDocument, id: string): Json => {
  const s = doc.scenes[id];
  if (!s) throw new VNError('NOT_FOUND', `/scenes/${id}: cena não existe.`);
  return s;
};
const has = (o: unknown, key: string): boolean => typeof o === 'object' && o !== null && Object.prototype.hasOwnProperty.call(o, key);

/** `replace` ou `add` do campo `key` de `base`; `undefined` apaga (e não falha se já não existe). */
function setKey(base: string, target: unknown, key: string, value: unknown): Operation[] {
  const present = has(target, key);
  if (value === undefined) return present ? [{ op: 'remove', path: `${base}/${key}` }] : [];
  return [{ op: present ? 'replace' : 'add', path: `${base}/${key}`, value }];
}

/** O capítulo ainda não diz o que vem depois e não encerra o jogo de propósito. */
export function canLinkNext(doc: LogicalDocument, chapterId: string): boolean {
  const c = doc.chapters[chapterId] as Json | undefined;
  return !!c && ((c.next ?? []) as unknown[]).length === 0 && (c.completion as Json | undefined)?.on_exhausted !== 'end_game';
}
const linkNextOps = (doc: LogicalDocument, from: string, to: string): Operation[] => setKey(`/chapters/${from}`, doc.chapters[from], 'next', [{ chapter: to, priority: 100 }]);

/** Põe `to` como o capítulo seguinte de `from` (conserto do aviso "o jogo nunca chega neste capítulo"). */
export const linkChapter: Command<{ from: string; to: string }> = {
  id: 'chapter.link',
  label: lab('chapter_add_next'),
  build(doc, { from, to }) {
    chapterOf(doc, from);
    chapterOf(doc, to);
    return canLinkNext(doc, from) ? linkNextOps(doc, from, to) : [];
  },
};

export interface CreateChapterArgs {
  id: string;
  title: string;
}

/**
 * Cria um capítulo vazio no fim da ordem de autoria e o liga ao anterior: sem `next` o jogo acabaria no capítulo de
 * antes e o novo nunca tocaria. Não mexe em quem já tem próximo capítulo ou encerra o jogo de propósito.
 */
export const createChapter: Command<CreateChapterArgs> = {
  id: 'chapter.create',
  label: lab('chapter_create'),
  build(doc, a) {
    const ops: Operation[] = [{ op: 'add', path: `/chapters/${a.id}`, value: { id: a.id, title: a.title } }];
    const order = (doc.project as Json).chapters;
    if (Array.isArray(order)) ops.push({ op: 'add', path: '/project/chapters/-', value: a.id });
    const last = orderedChapterIds(doc).at(-1);
    if (last && canLinkNext(doc, last)) ops.push(...linkNextOps(doc, last, a.id));
    return ops;
  },
};

export interface SetChapterFieldArgs {
  chapterId: string;
  /** Caminho dentro do capítulo: `/title`, `/entry_scene`, `/completion/on_exhausted`… */
  path: string;
  value: unknown;
}

/** Edita um campo do capítulo; `undefined` apaga. Cria `completion` quando falta. */
export const setChapterField: Command<SetChapterFieldArgs> = {
  id: 'chapter.set',
  label: ({ path }) => fieldLab(path, 'edit_chapter', { title: 'studio/chapters/f_title', priority: 'studio/chapters/priority', fallback_scene: 'studio/chapters/fallback' }),
  build(doc, { chapterId, path, value }) {
    const chapter = chapterOf(doc, chapterId);
    const segs = path.split('/').slice(1);
    const ops: Operation[] = [];
    let target: unknown = chapter;
    let base = `/chapters/${chapterId}`;
    for (const seg of segs.slice(0, -1)) {
      if (!has(target, seg)) {
        if (value === undefined) return [];
        ops.push({ op: 'add', path: `${base}/${seg}`, value: {} });
        target = {};
      } else target = (target as Json)[seg];
      base += `/${seg}`;
    }
    return [...ops, ...setKey(base, target, segs[segs.length - 1] as string, value)];
  },
};

export interface SetSchedulingArgs {
  sceneId: string;
  /** Campo de `scheduling` (Data Model §8.1); `undefined` volta ao padrão. */
  field: keyof Scheduling;
  value: unknown;
}

/** Edita um campo de `scheduling` (painel "Avançado"). */
export const setSchedulingField: Command<SetSchedulingArgs> = {
  id: 'scene.scheduling.set',
  label: ({ field }) => lab('schedule_field', { field: { key: `studio/chapters/${field === 'exclusive_groups' ? 'groups' : field}` } }),
  build(doc, { sceneId, field, value }) {
    const scene = sceneOf(doc, sceneId);
    if (!has(scene, 'scheduling')) {
      if (value === undefined) return [];
      return [{ op: 'add', path: `/scenes/${sceneId}/scheduling`, value: { [field]: value } }];
    }
    return setKey(`/scenes/${sceneId}/scheduling`, scene.scheduling, field, value);
  },
};

export interface ApplyPresetArgs {
  sceneId: string;
  preset: PresetId;
}

/**
 * Aplica uma predefinição (Req §3.2): grava só os campos que ela define e preserva condições, grupos,
 * peso e ordem. Os campos que a predefinição não define (ex.: `manual` não fala de prioridade) seguem como estão.
 */
export const applyPreset: Command<ApplyPresetArgs> = {
  id: 'scene.scheduling.preset',
  label: ({ preset }) => lab('schedule_preset', { preset: { key: `studio/chapters/preset_${preset}` } }),
  build(doc, { sceneId, preset }) {
    const scene = sceneOf(doc, sceneId);
    const base = `/scenes/${sceneId}/scheduling`;
    const fields = PRESETS[preset] as Record<string, unknown>;
    if (!has(scene, 'scheduling')) return [{ op: 'add', path: base, value: { ...fields } }];
    return Object.entries(fields).flatMap(([k, v]) => setKey(base, scene.scheduling, k, v));
  },
};

export interface MoveSceneArgs {
  sceneId: string;
  /** Capítulo de destino; `null` = cena global. */
  chapter: string | null;
}

/** Tira a cena do capítulo antigo (abertura, reserva e grupos dele) e a põe no novo. */
function moveOps(doc: LogicalDocument, sceneId: string, chapter: string | null): Operation[] {
  const scene = sceneOf(doc, sceneId);
  if (chapter !== null) chapterOf(doc, chapter);
  const from = (scene.chapter as string | null | undefined) ?? null;
  if (from === chapter) return [];
  const ops: Operation[] = [];
  if (from !== null && doc.chapters[from]) {
    const c = doc.chapters[from] as Json;
    if (c.entry_scene === sceneId) ops.push({ op: 'remove', path: `/chapters/${from}/entry_scene` });
    const comp = c.completion as Json | undefined;
    if (comp?.fallback_scene === sceneId) {
      ops.push({ op: 'remove', path: `/chapters/${from}/completion/fallback_scene` });
      if (comp.on_exhausted === 'scene') ops.push({ op: 'replace', path: `/chapters/${from}/completion/on_exhausted`, value: 'advance' });
    }
  }
  // grupos do capítulo antigo não valem mais para a cena (R008)
  const groups = (((scene.scheduling as Scheduling | undefined)?.exclusive_groups ?? []) as string[]);
  const old = ((from && (doc.chapters[from] as Json | undefined)?.exclusive_groups) || []) as { id: string }[];
  const oldIds = new Set(old.map((g) => g.id));
  const kept = groups.filter((g) => !oldIds.has(g));
  if (kept.length !== groups.length) ops.push(...setKey(`/scenes/${sceneId}/scheduling`, scene.scheduling, 'exclusive_groups', kept.length ? kept : undefined));
  ops.push({ op: 'replace', path: `/scenes/${sceneId}/chapter`, value: chapter });
  return ops;
}

/** Muda a cena de capítulo. Se ela era `entry_scene` ou `fallback_scene` do capítulo antigo, o vínculo é desfeito. */
export const moveScene: Command<MoveSceneArgs> = {
  id: 'scene.move',
  label: lab('move_scene'),
  build: (doc, { sceneId, chapter }) => moveOps(doc, sceneId, chapter),
};

export interface MoveScenesArgs {
  sceneIds: string[];
  chapter: string | null;
  /** Ligações que deixariam de valer (R014) voltam à seleção de cenas em vez de ficarem quebradas. */
  unlink?: boolean;
}

/** Muda várias cenas de capítulo num passo só de desfazer. */
export const moveScenes: Command<MoveScenesArgs> = {
  id: 'scenes.move',
  label: lab('move_scene'),
  build: (doc, { sceneIds, chapter, unlink }) => [
    ...(unlink ? unlinkOps(linksBrokenByMove(doc, new Set(sceneIds), chapter)) : []),
    ...sceneIds.flatMap((id) => moveOps(doc, id, chapter)),
  ],
};

const byId = (doc: LogicalDocument, ids: string[]): Json[] => ids.map((id) => doc.scenes[id] as Json);
const inOrder = (scenes: Json[]): boolean => scenes.every((s, i) => i === 0 || compareScenes(scenes[i - 1] as Json, s) < 0);
const orderOf = (s: Json | undefined): number | undefined => (s?.scheduling as Scheduling | undefined)?.order;
const withOrder = (s: Json, order: number): Json => ({ ...s, scheduling: { ...(s.scheduling as Json | undefined), order } });

/**
 * Operações para as cenas ficarem nesta ordem mexendo no menor número delas: só a que mudou de lugar, quando cabe um
 * número entre as vizinhas; senão, as que vêm até ela (as seguintes já ficam por último, pela criação).
 */
function orderOps(doc: LogicalDocument, ids: string[], movedId: string): Operation[] {
  const scenes = byId(doc, ids);
  if (inOrder(scenes)) return [];
  const at = ids.indexOf(movedId);
  const set = (s: Json, order: number): Operation[] => (s.scheduling === undefined ? [{ op: 'add', path: `/scenes/${String(s.id)}/scheduling`, value: { order } }] : setKey(`/scenes/${String(s.id)}/scheduling`, s.scheduling, 'order', order));
  const before = at === 0 ? undefined : orderOf(scenes[at - 1]);
  const after = orderOf(scenes[at + 1]);
  if (at === 0 || before !== undefined) {
    const low = before ?? (after ?? 20) - 20;
    const guess = after === undefined ? low + 10 : Math.floor((low + after) / 2);
    const tried = scenes.map((s, i) => (i === at ? withOrder(s, guess) : s));
    if (inOrder(tried)) return set(scenes[at] as Json, guess);
  }
  let last = ids.length - 1;
  while (last > at && orderOf(scenes[last]) === undefined && inOrder(scenes.slice(last))) last--;
  return scenes.slice(0, last + 1).flatMap((s, i) => (orderOf(s) === (i + 1) * 10 ? [] : set(s, (i + 1) * 10)));
}

export interface PlaceSceneArgs {
  sceneId: string;
  chapter: string | null;
  /** Fica antes desta cena; `null` = no fim do capítulo. */
  beforeId: string | null;
  /** Só muda a ordem dentro do capítulo (para o nome no histórico). */
  sameChapter?: boolean;
}

/** Põe a cena num ponto da ordem de um capítulo (`scheduling.order`, o desempate do agendador), num passo de desfazer. */
export const placeScene: Command<PlaceSceneArgs> = {
  id: 'scene.place',
  label: ({ sameChapter }) => lab(sameChapter ? 'scene_order' : 'move_scene'),
  build(doc, { sceneId, chapter, beforeId }) {
    const move = moveOps(doc, sceneId, chapter);
    const next = move.length > 0 ? applyPatch(doc, withTests(doc, move)).doc : doc;
    const ids = (Object.values(next.scenes) as Json[])
      .filter((s) => ((s.chapter as string | null | undefined) ?? null) === chapter && s.id !== sceneId)
      .sort(compareScenes)
      .map((s) => String(s.id));
    const at = beforeId === null ? -1 : ids.indexOf(beforeId);
    ids.splice(at < 0 ? ids.length : at, 0, sceneId);
    return [...move, ...orderOps(next, ids, sceneId)];
  },
};

const plainNext = (doc: LogicalDocument, id: string): string[] | null => {
  const next = ((doc.chapters[id] as Json).next ?? []) as { chapter: string; conditions?: Json[] }[];
  return next.some((n) => (n.conditions ?? []).length > 0) ? null : next.map((n) => n.chapter);
};

/** A história é uma sequência simples: começa no primeiro capítulo da lista e cada um segue para o de baixo, sem condição. */
export function linearStory(doc: LogicalDocument): boolean {
  const ids = orderedChapterIds(doc);
  // um "fim do jogo" escolhido pelo autor fica preso ao capítulo dele: mudar a ordem poria o fim no meio
  const endsHere = (id: string): boolean => ((doc.chapters[id] as Json).completion as Json | undefined)?.on_exhausted === 'end_game';
  return (doc.project as Json).start_chapter === ids[0] && ids.every((id, i) => plainNext(doc, id)?.join() === (ids[i + 1] ?? '') && !endsHere(id));
}

/**
 * Muda o lugar do capítulo na lista. Se a história é uma sequência simples (`linearStory`), o que toca acompanha a lista:
 * capítulo inicial e `next` são refeitos. Senão, só a ordem da lista muda, porque as ligações são escolhas do autor.
 */
export const moveChapter: Command<{ chapterId: string; toIndex: number }> = {
  id: 'chapter.move',
  label: lab('chapter_move'),
  build(doc, { chapterId, toIndex }) {
    chapterOf(doc, chapterId);
    const ids = orderedChapterIds(doc);
    const rest = ids.filter((id) => id !== chapterId);
    const order = [...rest.slice(0, toIndex), chapterId, ...rest.slice(toIndex)];
    if (order.join() === ids.join()) return [];
    const ops: Operation[] = [{ op: (doc.project as Json).chapters === undefined ? 'add' : 'replace', path: '/project/chapters', value: order }];
    if (!linearStory(doc)) return ops;
    if (order[0] !== ids[0]) ops.push({ op: 'replace', path: '/project/start_chapter', value: order[0] });
    order.forEach((id, i) => {
      const to = order[i + 1];
      if (plainNext(doc, id)?.join() === (to ?? '')) return;
      ops.push(...setKey(`/chapters/${id}`, doc.chapters[id], 'next', to ? [{ chapter: to, priority: 100 }] : undefined));
    });
    return ops;
  },
};

export interface DuplicateSceneArgs {
  sceneId: string;
  /** Id da cópia. */
  newId: string;
  title: string;
  /** Gera um id novo (UUID) para cada passo e item copiado. */
  makeId: () => string;
}

/** Chaves cujo valor é o id de um passo da mesma cena. */
const NODE_REF_KEYS = new Set(['next', 'goto', 'else', 'on_fail', 'on_error']);
const ITEM_LISTS = new Set(['options', 'cases', 'hotspots']);

/**
 * Copia a cena com ids novos em todos os passos e itens (opções, casos, áreas), e reaponta para a cópia tudo que apontava
 * para dentro da cena (`next`, `goto`, `else`, `on_fail`, `on_error`, desfechos de plugin, `start`). A cópia nasce no mesmo
 * capítulo, sem ser `entry_scene` nem `fallback_scene` de ninguém, com o título dado.
 */
export const duplicateScene: Command<DuplicateSceneArgs> = {
  id: 'scene.duplicate',
  label: lab('duplicate_scene'),
  build(doc, { sceneId, newId, title, makeId }) {
    const scene = sceneOf(doc, sceneId);
    const nodes = (scene.nodes ?? []) as Json[];
    const nodeIds = new Map(nodes.map((n) => [String(n.id), makeId()]));
    const remap = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(remap);
      if (value && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value as Json).map(([k, v]) => {
            if (NODE_REF_KEYS.has(k) && typeof v === 'string') return [k, nodeIds.get(v) ?? v];
            if (k === 'outcomes' && v && typeof v === 'object') return [k, Object.fromEntries(Object.entries(v as Json).map(([name, target]) => [name, typeof target === 'string' ? (nodeIds.get(target) ?? target) : target]))];
            // itens de lista do passo (opções, casos, áreas) ganham id novo; `id` em outros lugares (params de plugin etc.) é dado do autor
            if (ITEM_LISTS.has(k) && Array.isArray(v)) return [k, v.map((item) => ({ ...(remap(item) as Json), id: makeId() }))];
            return [k, remap(v)];
          }),
        );
      }
      return value;
    };
    const copy: Json = { ...(scene as Json), id: newId, title };
    copy.nodes = nodes.map((n) => ({ ...(remap(n) as Json), id: nodeIds.get(String(n.id)) as string })) as Json[];
    if (typeof scene.start === 'string') copy.start = nodeIds.get(scene.start) ?? scene.start;
    return [{ op: 'add', path: `/scenes/${newId}`, value: copy }];
  },
};

/**
 * Apaga a cena (o arquivo some no próximo salvamento). Se ela era `entry_scene` ou `fallback_scene` do
 * capítulo, o vínculo é desfeito (senão seria R006), e as traduções dela vão junto. Se outra cena termina mandando
 * para ela, recusa: quem escreve precisa decidir. Com `unlink` (o autor confirmou), essas cenas voltam à seleção de cenas.
 */
export const deleteScene: Command<{ sceneId: string; unlink?: boolean }> = {
  id: 'scene.delete',
  label: lab('delete_scene'),
  build(doc, { sceneId, unlink }) {
    sceneOf(doc, sceneId);
    const links = linksTo(doc, sceneId);
    if (links.length > 0 && !unlink) throw new VNError('VALIDATION_FAILED', `Outras cenas terminam indo para esta (${links.map((l) => sceneTitle(doc, l.from)).join(', ')}). Mude o destino delas antes de apagar.`);
    const ops: Operation[] = [...unlinkOps(links), ...localeOps(doc, sceneId)];
    for (const [cid, c] of Object.entries(doc.chapters)) {
      if (c.entry_scene === sceneId) ops.push({ op: 'remove', path: `/chapters/${cid}/entry_scene` });
      const comp = c.completion as Json | undefined;
      if (comp?.fallback_scene === sceneId) {
        ops.push({ op: 'remove', path: `/chapters/${cid}/completion/fallback_scene` });
        if (comp.on_exhausted === 'scene') ops.push({ op: 'replace', path: `/chapters/${cid}/completion/on_exhausted`, value: 'advance' });
      }
    }
    ops.push({ op: 'remove', path: `/scenes/${sceneId}` });
    return ops;
  },
};

export interface DeleteChapterArgs {
  chapterId: string;
  /** O que fazer com as cenas do capítulo: apagar junto, ou deixá-las como cenas globais. */
  scenes: 'delete' | 'global';
}

/** Cenas que estão no capítulo. */
export const scenesOfChapter = (doc: LogicalDocument, chapterId: string): string[] =>
  Object.values(doc.scenes).filter((s) => s.chapter === chapterId).map((s) => String(s.id));

/** Capítulos que listam este em `next`, para o aviso antes de apagar. */
export const chaptersPointingTo = (doc: LogicalDocument, chapterId: string): string[] =>
  Object.values(doc.chapters).filter((c) => c.id !== chapterId && ((c.next ?? []) as { chapter?: string }[]).some((n) => n.chapter === chapterId)).map((c) => String(c.id));

/**
 * Apaga o capítulo (F4.2, #308) e desfaz tudo que apontava para ele: a ordem em `project.chapters`, as entradas
 * `next` de outros capítulos e, se era o capítulo inicial, passa o início para o primeiro que sobrar. Não apaga
 * o último capítulo (o projeto exige `start_chapter`). Com `scenes: 'delete'`, recusa se uma cena de fora termina
 * indo para uma cena que sumiria; com `'global'`, as cenas ficam sem capítulo e perdem os grupos dele (R008).
 * Um passo de undo.
 */
export const deleteChapter: Command<DeleteChapterArgs> = {
  id: 'chapter.delete',
  label: lab('chapter_delete'),
  build(doc, { chapterId, scenes }) {
    chapterOf(doc, chapterId);
    const others = Object.keys(doc.chapters).filter((id) => id !== chapterId);
    if (others.length === 0) throw new VNError('VALIDATION_FAILED', 'O projeto precisa de pelo menos um capítulo.');
    const mine = scenesOfChapter(doc, chapterId);
    const ops: Operation[] = [];
    if (scenes === 'delete') {
      const going = new Set(mine);
      for (const id of mine) {
        const from = linksTo(doc, id).filter((l) => !going.has(l.from));
        if (from.length > 0) throw new VNError('VALIDATION_FAILED', `Outras cenas terminam indo para "${sceneTitle(doc, id)}" (${from.map((l) => sceneTitle(doc, l.from)).join(', ')}). Mude o destino delas antes de apagar o capítulo.`);
      }
      for (const id of mine) ops.push(...localeOps(doc, id), { op: 'remove', path: `/scenes/${id}` });
    } else {
      const groupIds = new Set((((doc.chapters[chapterId] as Json).exclusive_groups ?? []) as { id: string }[]).map((g) => g.id));
      for (const id of mine) {
        const scene = sceneOf(doc, id);
        const sched = scene.scheduling as Scheduling | undefined;
        const kept = (sched?.exclusive_groups ?? []).filter((g) => !groupIds.has(g));
        if (sched && kept.length !== (sched.exclusive_groups ?? []).length) ops.push(...setKey(`/scenes/${id}/scheduling`, sched, 'exclusive_groups', kept.length ? kept : undefined));
        ops.push({ op: 'replace', path: `/scenes/${id}/chapter`, value: null });
      }
    }
    // `next` de outros capítulos (do último índice para o primeiro, para os índices não andarem). Quem só seguia para este
    // passa a seguir para onde ele seguia: apagar o capítulo do meio não corta a história.
    const heirs = (((doc.chapters[chapterId] as Json).next ?? []) as { chapter?: string }[]).filter((n) => n.chapter !== chapterId);
    for (const cid of others) {
      const next = ((doc.chapters[cid] as Json).next ?? []) as { chapter?: string }[];
      const idx = next.map((n, i) => (n.chapter === chapterId ? i : -1)).filter((i) => i >= 0);
      const inherited = heirs.filter((n) => n.chapter !== cid);
      if (idx.length === next.length && idx.length > 0) ops.push(inherited.length > 0 && next.length === 1 ? { op: 'replace', path: `/chapters/${cid}/next`, value: inherited } : { op: 'remove', path: `/chapters/${cid}/next` });
      else for (const i of idx.reverse()) ops.push({ op: 'remove', path: `/chapters/${cid}/next/${i}` });
    }
    const project = doc.project as Json;
    const order = (Array.isArray(project.chapters) ? project.chapters : []) as string[];
    const at = order.indexOf(chapterId);
    if (at >= 0) ops.push({ op: 'remove', path: `/project/chapters/${at}` });
    if (project.start_chapter === chapterId) {
      const first = order.find((id) => id !== chapterId && doc.chapters[id]) ?? (others[0] as string);
      ops.push({ op: 'replace', path: '/project/start_chapter', value: first });
    }
    ops.push({ op: 'remove', path: `/chapters/${chapterId}` });
    return ops;
  },
};

export interface ChapterGroupArgs {
  chapterId: string;
  id: string;
  description?: string;
}

/** Id de grupo a partir do nome que o autor escreveu ("Evento da noite" → `evento_da_noite`), sem repetir outro (R015). */
export function groupIdFor(doc: LogicalDocument, chapterId: string, name: string): string {
  const taken = new Set([...(((doc.project as Json).exclusive_groups ?? []) as { id: string }[]), ...(((doc.chapters[chapterId] as Json | undefined)?.exclusive_groups ?? []) as { id: string }[])].map((g) => g.id));
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 56) || 'grupo';
  let id = slug;
  for (let n = 2; taken.has(id); n++) id = `${slug}_${n}`;
  return id;
}

/** Cria um grupo de exclusividade do capítulo (Data Model §7). O id é único no capítulo e no projeto (R015). */
export const addChapterGroup: Command<ChapterGroupArgs> = {
  id: 'chapter.group.add',
  label: lab('excl_create'),
  build(doc, { chapterId, id, description }) {
    const chapter = chapterOf(doc, chapterId);
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(id)) throw new VNError('INVALID_PATCH', `Nome de grupo inválido: ${id}`);
    const mine = ((chapter.exclusive_groups ?? []) as { id: string }[]).map((g) => g.id);
    const project = (((doc.project as Json).exclusive_groups ?? []) as { id: string }[]).map((g) => g.id);
    if (mine.includes(id) || project.includes(id)) throw new VNError('INVALID_PATCH', `Já existe um grupo "${id}" (R015).`);
    const value = description ? { id, description } : { id };
    return has(chapter, 'exclusive_groups')
      ? [{ op: 'add', path: `/chapters/${chapterId}/exclusive_groups/-`, value }]
      : [{ op: 'add', path: `/chapters/${chapterId}/exclusive_groups`, value: [value] }];
  },
};

/** Apaga o grupo e o tira de todas as cenas que o usavam (senão seria R008). */
export const removeChapterGroup: Command<{ chapterId: string; id: string }> = {
  id: 'chapter.group.remove',
  label: lab('excl_delete'),
  build(doc, { chapterId, id }) {
    const chapter = chapterOf(doc, chapterId);
    const groups = (chapter.exclusive_groups ?? []) as { id: string }[];
    const index = groups.findIndex((g) => g.id === id);
    if (index < 0) return [];
    const ops: Operation[] = [];
    for (const s of Object.values(doc.scenes)) {
      const sched = s.scheduling as Scheduling | undefined;
      if (s.chapter !== chapterId || !sched?.exclusive_groups?.includes(id)) continue;
      const rest = sched.exclusive_groups.filter((g) => g !== id);
      ops.push(...setKey(`/scenes/${s.id as string}/scheduling`, sched, 'exclusive_groups', rest.length ? rest : undefined));
    }
    ops.push(groups.length === 1 ? { op: 'remove', path: `/chapters/${chapterId}/exclusive_groups` } : { op: 'remove', path: `/chapters/${chapterId}/exclusive_groups/${index}` });
    return ops;
  },
};

export interface SceneGroupArgs {
  sceneId: string;
  group: string;
  member: boolean;
}

/** Põe ou tira a cena de um grupo de exclusividade. */
export const setSceneGroup: Command<SceneGroupArgs> = {
  id: 'scene.group.set',
  label: lab('excl_scene'),
  build(doc, { sceneId, group, member }) {
    const scene = sceneOf(doc, sceneId);
    const sched = scene.scheduling as Scheduling | undefined;
    const current = sched?.exclusive_groups ?? [];
    if (current.includes(group) === member) return [];
    const next = member ? [...current, group] : current.filter((g) => g !== group);
    return sched ? setKey(`/scenes/${sceneId}/scheduling`, sched, 'exclusive_groups', next.length ? next : undefined) : [{ op: 'add', path: `/scenes/${sceneId}/scheduling`, value: { exclusive_groups: next } }];
  },
};

export interface SetExhaustedArgs {
  chapterId: string;
  value: 'advance' | 'scene' | 'end_game';
  /** Cena de reserva a usar com `scene` (se o capítulo ainda não tem uma). */
  fallbackScene?: string;
}

/** Muda `completion.on_exhausted`; com `scene` garante `fallback_scene`, sem `scene` apaga a cena de reserva. */
export const setOnExhausted: Command<SetExhaustedArgs> = {
  id: 'chapter.on_exhausted',
  label: lab('edit_on_exhausted'),
  build(doc, { chapterId, value, fallbackScene }) {
    const chapter = chapterOf(doc, chapterId);
    const base = `/chapters/${chapterId}/completion`;
    const comp = chapter.completion as Json | undefined;
    const fb = value === 'scene' ? ((comp?.fallback_scene as string | undefined) ?? fallbackScene) : undefined;
    if (value === 'scene' && !fb) throw new VNError('INVALID_PATCH', 'Escolha uma cena de reserva (completion.fallback_scene).');
    if (!comp) return [{ op: 'add', path: base, value: { on_exhausted: value, ...(fb ? { fallback_scene: fb } : {}) } }];
    return [...setKey(base, comp, 'on_exhausted', value), ...setKey(base, comp, 'fallback_scene', fb)];
  },
};
