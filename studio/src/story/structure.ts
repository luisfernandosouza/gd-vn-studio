import type { LogicalDocument } from '../document';
import type { Json } from '../scene-editor/nodes';

/**
 * Estrutura da história, na mesma ordem em todas as telas: capítulos como em `project.chapters`; cenas por
 * `scheduling.order` e, sem ele, pela criação (o id é UUIDv7), que é também o desempate do agendador (Runtime Spec §4.3).
 */
export interface SceneEntry {
  id: string;
  title: string;
  chapter: string | null;
}
export interface ChapterEntry {
  id: string;
  title: string;
}

/** Capítulos na ordem de autoria (`project.chapters`); os que faltam na lista vão para o fim (W018). */
export function orderedChapterIds(doc: LogicalDocument): string[] {
  const order = (((doc.project as Json).chapters as unknown[] | undefined) ?? []).filter((id): id is string => typeof id === 'string' && !!doc.chapters[id]);
  const listed = new Set(order);
  return [...listed, ...Object.keys(doc.chapters).filter((id) => !listed.has(id))];
}

export const orderedChapters = (doc: LogicalDocument): ChapterEntry[] => orderedChapterIds(doc).map((id) => ({ id, title: String((doc.chapters[id] as Json).title || id) }));

const orderOf = (scene: Json): number => {
  const order = (scene.scheduling as Json | undefined)?.order;
  return typeof order === 'number' ? order : Infinity;
};

/** Compara duas cenas pela ordem de autoria. */
export function compareScenes(a: Json, b: Json): number {
  const x = orderOf(a);
  const y = orderOf(b);
  if (x !== y) return x < y ? -1 : 1;
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/** Todas as cenas: as de cada capítulo, na ordem dos capítulos, e por fim as sem capítulo. */
export function orderedScenes(doc: LogicalDocument): SceneEntry[] {
  const rank = new Map(orderedChapterIds(doc).map((id, i) => [id, i]));
  const at = (s: Json): number => rank.get(String(s.chapter)) ?? rank.size;
  return (Object.values(doc.scenes) as Json[])
    .slice()
    .sort((a, b) => at(a) - at(b) || compareScenes(a, b))
    .map((s) => ({ id: String(s.id), title: String(s.title || s.id), chapter: (s.chapter as string | null | undefined) ?? null }));
}

/** Cenas que `then.scene` pode pedir (R014, Data Model §7): do mesmo capítulo ou sem capítulo; uma sem capítulo só pede outra sem capítulo. */
export const requestableScenes = <S extends { chapter: string | null }>(scenes: readonly S[], chapter: string | null): S[] => scenes.filter((s) => s.chapter === null || (chapter !== null && s.chapter === chapter));
