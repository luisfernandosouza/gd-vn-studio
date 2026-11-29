import { useMemo } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { buildCatalog, entitySysVars } from '../scene-editor/logic';
import type { Json } from '../scene-editor/nodes';
import type { ExplainEnv } from './explain';

const titleOf = (e: Json | undefined, fallback: string): string => String(e?.title ?? fallback);

/** Nomes do projeto no lugar dos UUIDs, para as frases de `explain.ts`. */
export function useExplainEnv(doc: LogicalDocument, sceneId: string): ExplainEnv {
  const t = useT();
  return useMemo<ExplainEnv>(() => {
    const vars = [
      ...buildCatalog(doc, sceneId, (id) => id.replace(/^sys\./, '')),
      ...entitySysVars(doc, {
        scenePlays: (title) => t('studio/logic/sys/scene_plays', { title }),
        chapterDone: (title) => t('studio/logic/sys/chapter_done', { title }),
        ending: (name) => t('studio/logic/sys/ending', { name }),
      }),
    ];
    const groups = new Map<string, string>();
    const collect = (list: unknown): void => {
      for (const g of Array.isArray(list) ? (list as { id: string; description?: string }[]) : []) groups.set(g.id, g.description || g.id);
    };
    collect((doc.project as Json).exclusive_groups);
    for (const c of Object.values(doc.chapters) as Json[]) collect(c.exclusive_groups);
    return {
      t,
      sceneTitle: (id) => titleOf(doc.scenes[id] as Json | undefined, id),
      chapterTitle: (id) => titleOf(doc.chapters[id] as Json | undefined, id),
      varLabel: (id) => vars.find((v) => v.id === id)?.label ?? id,
      groupName: (id) => groups.get(id) ?? id,
      priorityOf: (id) => {
        const s = doc.scenes[id] as { scheduling?: { priority?: number } } | undefined;
        return s ? (s.scheduling?.priority ?? 100) : undefined;
      },
    };
  }, [doc, sceneId, t]);
}

