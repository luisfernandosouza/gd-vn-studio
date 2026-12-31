import { canLinkNext, linkChapter } from '../chapter-manager/commands';
import type { Command, LogicalDocument } from '../document';
import { lab } from '../document/label';
import { t } from '../i18n';
import type { RevealTarget } from '../navigation/reveal';
import { sceneEdges } from '../scene-editor/graph';
import type { SceneNode } from '../scene-editor/nodes';
import { chapterTitle, sceneTitle } from '../story/links';
import { orderedChapterIds } from '../story/structure';
import type { Problem } from './engine';

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** Capítulos a que o jogo pode chegar: do inicial, seguindo `next` (sem julgar as condições). */
export function reachableChapters(doc: LogicalDocument): Set<string> {
  const seen = new Set<string>();
  const queue = [String((doc.project as Json).start_chapter ?? '')];
  while (queue.length > 0) {
    const id = queue.pop() as string;
    if (seen.has(id) || !doc.chapters[id]) continue;
    seen.add(id);
    for (const n of list(doc.chapters[id].next)) queue.push(String(n.chapter));
  }
  return seen;
}

/** Todo caminho da cena termina em "encerrar o jogo" (sem isso, em algum deles a história segue). */
export function alwaysEndsGame(scene: Json): boolean {
  const nodes = list(scene.nodes) as unknown as SceneNode[];
  const start = nodes.find((n) => n.id === scene.start) ?? nodes[0];
  if (!start) return false;
  const edges = sceneEdges(nodes);
  const last = nodes[nodes.length - 1];
  const seen = new Set<string>();
  const queue = [start.id];
  let ends = false;
  while (queue.length > 0) {
    const id = queue.pop() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.find((n) => n.id === id) as SceneNode;
    if (node.type === 'end') {
      if (node.then !== 'end_game') return false;
      ends = true;
      continue;
    }
    const out = edges.filter((e) => e.source === id);
    // o último passo sem "Próximo passo" termina a cena e volta à seleção
    if (out.length === 0 || (node === last && node.type !== 'jump' && !node.next)) return false;
    queue.push(...out.map((e) => e.target));
  }
  return ends;
}

/** Condição que vale sempre porque só tem grupos vazios ("todas estas" sem nenhuma dentro). */
const alwaysTrue = (c: Json): boolean => Array.isArray(c.all) && list(c.all).every(alwaysTrue);

/** Ids citados como valor em qualquer lugar do projeto: destinos, telas, permissões de plugin. */
function citedIds(doc: LogicalDocument): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, key?: string): void => {
    if (typeof v === 'string') {
      if (key !== 'id') out.add(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk([doc.project, doc.plugins, doc.ui, doc.sets, doc.chapters]);
  for (const [id, s] of Object.entries(doc.scenes)) {
    const before = out.has(id);
    walk(s.nodes);
    if (!before) out.delete(id); // a cena que só pede a si mesma continua sem quem a chame
  }
  return out;
}

/**
 * História que o jogo nunca mostra (Data Model §11, W026 a W029). São decisões válidas para o runtime, então são avisos,
 * e o validador de referência não os confere: quem monta a história no Studio é que precisa saber.
 */
export function checkStory(doc: LogicalDocument): Problem[] {
  const out: Problem[] = [];
  const add = (code: string, where: string, target: RevealTarget, place: string, message: string, detail: string): void =>
    void out.push({ key: `${code}|${where}`, severity: 'warning', code, message, place, detail: `${code} ${where}: ${detail}`, target, where });
  const inChapter = (id: string): string => t('studio/story/place_chapter', { chapter: chapterTitle(doc, id) });

  const reach = reachableChapters(doc);
  if (reach.size > 0) {
    for (const id of orderedChapterIds(doc)) {
      if (!reach.has(id)) add('W026', `chapters/${id}`, { kind: 'chapter', chapterId: id }, inChapter(id), t('studio/story/w026', { chapter: chapterTitle(doc, id) }), 'nenhum next leva do start_chapter até aqui');
    }
  }

  const cited = citedIds(doc);
  const scenes = Object.entries(doc.scenes) as [string, Json][];
  for (const [id, scene] of scenes) {
    if ((scene.scheduling as Json | undefined)?.mode !== 'manual' || cited.has(id)) continue;
    add('W027', `scenes/${id}/scheduling`, { kind: 'scene', sceneId: id, part: 'scheduling' }, t('studio/story/place_scene', { scene: sceneTitle(doc, id) }), t('studio/story/w027', { scene: sceneTitle(doc, id) }), 'mode manual e nada aponta para a cena');
  }

  for (const [id, chapter] of Object.entries(doc.chapters) as [string, Json][]) {
    const entry = typeof chapter.entry_scene === 'string' ? (doc.scenes[chapter.entry_scene] as Json | undefined) : undefined;
    const rest = scenes.some(([sid, s]) => s.chapter === id && sid !== chapter.entry_scene) || list(chapter.next).length > 0;
    if (entry && rest && alwaysEndsGame(entry)) {
      const sceneId = String(entry.id);
      add('W028', `scenes/${sceneId}`, { kind: 'scene', sceneId }, t('studio/story/place_scene', { scene: sceneTitle(doc, sceneId) }), t('studio/story/w028', { scene: sceneTitle(doc, sceneId), chapter: chapterTitle(doc, id) }), `entry_scene de ${id} sempre termina em end_game`);
    }
    const conditions = list((chapter.completion as Json | undefined)?.conditions);
    if (conditions.length > 0 && conditions.every(alwaysTrue)) {
      add('W029', `chapters/${id}/completion`, { kind: 'chapter', chapterId: id }, inChapter(id), t('studio/story/w029', { chapter: chapterTitle(doc, id) }), 'completion.conditions só tem grupos vazios (sempre verdadeiros)');
    }
  }
  return out;
}

/** Todo "encerrar o jogo" da cena, fora os que dão um final, passa a voltar à seleção de cenas. */
const continueStory: Command<{ sceneId: string }> = {
  id: 'scene.continue_story',
  label: lab('edit_node'),
  build: (doc, { sceneId }) =>
    list((doc.scenes[sceneId] as Json | undefined)?.nodes)
      .filter((n) => n.type === 'end' && n.then === 'end_game' && !n.ending)
      .map((n) => ({ op: 'replace' as const, path: `/scenes/${sceneId}/nodes/@${String(n.id)}/then`, value: 'schedule' })),
};

const removeEmptyCompletion: Command<{ chapterId: string }> = {
  id: 'chapter.completion.clear',
  label: lab('edit_chapter'),
  build: (_doc, { chapterId }) => [{ op: 'remove', path: `/chapters/${chapterId}/completion/conditions` }],
};

export interface StoryFix {
  label: string;
  command: Command<never>;
  args: unknown;
}
const fix = <A,>(label: string, command: Command<A>, args: A): StoryFix => ({ label, command: command as unknown as Command<never>, args });

/** Consertos de um clique para os avisos de `checkStory`. */
export function storyFixes(problem: Pick<Problem, 'code' | 'target'>, doc: LogicalDocument): StoryFix[] {
  const { code, target } = problem;
  if (code === 'W026' && target.kind === 'chapter') {
    const order = orderedChapterIds(doc);
    const from = order[order.indexOf(target.chapterId) - 1];
    return from && canLinkNext(doc, from) ? [fix(t('studio/story/fix_link', { chapter: chapterTitle(doc, from) }), linkChapter, { from, to: target.chapterId })] : [];
  }
  if (code === 'W028' && target.kind === 'scene') {
    const args = { sceneId: target.sceneId };
    return continueStory.build(doc, args).length > 0 ? [fix(t('studio/story/fix_continue'), continueStory, args)] : [];
  }
  if (code === 'W029' && target.kind === 'chapter') return [fix(t('studio/story/fix_condition'), removeEmptyCompletion, { chapterId: target.chapterId })];
  return [];
}
