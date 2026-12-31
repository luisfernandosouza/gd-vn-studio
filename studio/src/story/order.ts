import type { LogicalDocument } from '../document';
import type { Json } from '../scene-editor/nodes';

/** Capítulos na ordem de autoria (`project.chapters`); os que faltam na lista vão para o fim (W018). */
export function orderedChapterIds(doc: LogicalDocument): string[] {
  const order = (((doc.project as Json).chapters as unknown[] | undefined) ?? []).filter((id): id is string => typeof id === 'string' && !!doc.chapters[id]);
  const listed = new Set(order);
  return [...listed, ...Object.keys(doc.chapters).filter((id) => !listed.has(id))];
}
