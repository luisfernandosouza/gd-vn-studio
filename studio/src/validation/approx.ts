import type { LogicalDocument } from '../document';
import type { Problem } from './engine';

type Json = Record<string, unknown>;

const nonEmpty = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null);

/**
 * W005 aproximado (Data Model §11; Runtime Spec §4.3). A regra exata exige decidir se as condições de cena podem ser
 * satisfeitas; aqui só o caso óbvio: o capítulo só termina ao cumprir `completion.conditions`, não tem `fallback_scene`
 * e (a) não tem nenhuma cena agendada ou (b) todas as cenas agendadas dependem de condições. Em qualquer dos dois, pode
 * não haver cena elegível, e o capítulo termina por "esgotado" sem ter cumprido o que o autor definiu.
 */
export function checkChapterScenes(doc: LogicalDocument): Problem[] {
  const problems: Problem[] = [];
  for (const [chapterId, chapterRaw] of Object.entries(doc.chapters)) {
    const chapter = chapterRaw as Json;
    const completion = (chapter.completion ?? {}) as Json;
    if (!nonEmpty(completion.conditions)) continue;
    if (typeof completion.fallback_scene === 'string' && completion.fallback_scene !== '') continue;
    const candidates = Object.values(doc.scenes as Record<string, Json>).filter((scene) => {
      if (scene.chapter !== chapterId && scene.chapter !== null && scene.chapter !== undefined) return false;
      return ((scene.scheduling ?? {}) as Json).mode !== 'manual';
    });
    const open = candidates.some((scene) => !nonEmpty(((scene.scheduling ?? {}) as Json).conditions));
    if (open) continue;
    const title = typeof chapter.title === 'string' && chapter.title !== '' ? chapter.title : 'sem título';
    const why = candidates.length === 0 ? 'não tem nenhuma cena agendada' : 'tem só cenas que dependem de condições';
    problems.push({
      key: `W005|chapters/${chapterId}`,
      severity: 'warning',
      code: 'W005',
      message: `O capítulo “${title}” pode ficar sem nenhuma cena disponível: ${why} e não tem cena de reserva (fallback_scene).`,
      place: `o capítulo “${title}”`,
      detail: `W005 chapters/${chapterId}: ${why}, completion.conditions definida e sem completion.fallback_scene`,
      target: { kind: 'chapter', chapterId },
      where: `chapters/${chapterId}`,
    });
  }
  return problems;
}
