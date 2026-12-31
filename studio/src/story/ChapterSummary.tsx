import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import type { Json } from '../scene-editor/nodes';
import { chapterTitle, sceneTitle } from './links';

/** O capítulo em uma frase: como abre, quando termina e o que toca depois. */
export function ChapterSummary({ doc, chapterId }: { doc: LogicalDocument; chapterId: string }) {
  const t = useT();
  const c = doc.chapters[chapterId] as Json;
  const completion = (c.completion ?? {}) as Json;
  const next = (c.next ?? []) as { chapter: string; conditions?: unknown[] }[];
  const name = (n: (typeof next)[number]): string => t((n.conditions ?? []).length > 0 ? 'studio/tree/next_if' : 'studio/tree/next_name', { chapter: chapterTitle(doc, n.chapter) });
  const parts = [
    ...((doc.project as Json).start_chapter === chapterId ? [t('studio/tree/sum_start')] : []),
    typeof c.entry_scene === 'string' ? t('studio/tree/sum_entry', { scene: sceneTitle(doc, c.entry_scene) }) : t('studio/tree/sum_no_entry'),
    t(((completion.conditions ?? []) as unknown[]).length > 0 ? 'studio/tree/sum_ends_if' : completion.on_exhausted === 'scene' ? 'studio/tree/sum_ends_never' : 'studio/tree/sum_ends'),
    completion.on_exhausted === 'end_game' || next.length === 0 ? t('studio/tree/sum_last') : t('studio/tree/sum_next', { chapters: next.map(name).join(', ') }),
  ];
  return <>{parts.join(' ')}</>;
}
