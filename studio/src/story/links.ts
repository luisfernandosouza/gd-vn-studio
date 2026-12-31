import type { LogicalDocument, Operation } from '../document';
import type { Json } from '../scene-editor/nodes';

/** Um "Fim da cena" que pede outra cena (`end.then.scene`). */
export interface SceneLink {
  from: string;
  nodeId: string;
  to: string;
}

export const chapterIdOf = (doc: LogicalDocument, sceneId: string): string | null => ((doc.scenes[sceneId] as Json | undefined)?.chapter as string | null | undefined) ?? null;
export const sceneTitle = (doc: LogicalDocument, id: string): string => String((doc.scenes[id] as Json | undefined)?.title || id);
export const chapterTitle = (doc: LogicalDocument, id: string): string => String((doc.chapters[id] as Json | undefined)?.title || id);

/** Todas as ligações entre cenas do projeto. */
export function sceneLinks(doc: LogicalDocument): SceneLink[] {
  const out: SceneLink[] = [];
  for (const [from, scene] of Object.entries(doc.scenes)) {
    for (const n of (scene.nodes ?? []) as Json[]) {
      const then = n.then as Json | string | undefined;
      if (n.type === 'end' && then && typeof then === 'object' && typeof then.scene === 'string') out.push({ from, nodeId: String(n.id), to: then.scene });
    }
  }
  return out;
}

export const linksTo = (doc: LogicalDocument, sceneId: string): SceneLink[] => sceneLinks(doc).filter((l) => l.to === sceneId && l.from !== sceneId);

/** Uma cena só pode pedir outra do mesmo capítulo ou uma global (R014, Data Model §7). */
const allowed = (from: string | null, to: string | null): boolean => to === null || from === to;

/** Ligações que valem hoje e deixariam de valer se as cenas `ids` fossem para `chapter`. */
export function linksBrokenByMove(doc: LogicalDocument, ids: ReadonlySet<string>, chapter: string | null): SceneLink[] {
  const after = (id: string): string | null => (ids.has(id) ? chapter : chapterIdOf(doc, id));
  return sceneLinks(doc).filter((l) => doc.scenes[l.to] && allowed(chapterIdOf(doc, l.from), chapterIdOf(doc, l.to)) && !allowed(after(l.from), after(l.to)));
}

/** A cena e as que precisam ir com ela para nenhuma ligação quebrar. */
export function linkedScenes(doc: LogicalDocument, sceneId: string, chapter: string | null): string[] {
  const ids = new Set([sceneId]);
  for (;;) {
    const broken = linksBrokenByMove(doc, ids, chapter);
    const before = ids.size;
    for (const l of broken) ids.add(l.from).add(l.to);
    if (ids.size === before) return [...ids];
  }
}

/** O "Fim da cena" passa a voltar à seleção de cenas. */
export const unlinkOps = (links: readonly SceneLink[]): Operation[] => links.map((l) => ({ op: 'replace', path: `/scenes/${l.from}/nodes/@${l.nodeId}/then`, value: 'schedule' }));

/** Capítulos em que a cena é a de abertura ou a de reserva. */
export function sceneRoles(doc: LogicalDocument, sceneId: string): { chapterId: string; role: 'entry' | 'fallback' }[] {
  return Object.entries(doc.chapters).flatMap(([chapterId, c]) => [
    ...(c.entry_scene === sceneId ? [{ chapterId, role: 'entry' as const }] : []),
    ...((c.completion as Json | undefined)?.fallback_scene === sceneId ? [{ chapterId, role: 'fallback' as const }] : []),
  ]);
}

/** Cenas e capítulos cujas condições ou textos citam a cena (`sys.scenes.<id>.…`), sem contar ela mesma. */
export function conditionsCiting(doc: LogicalDocument, sceneId: string): { kind: 'scene' | 'chapter'; id: string }[] {
  const needle = `sys.scenes.${sceneId}.`;
  const cites = (v: unknown): boolean => JSON.stringify(v).includes(needle);
  return [
    ...Object.entries(doc.scenes).filter(([id, s]) => id !== sceneId && cites(s)).map(([id]) => ({ kind: 'scene' as const, id })),
    ...Object.entries(doc.chapters).filter(([, c]) => cites(c)).map(([id]) => ({ kind: 'chapter' as const, id })),
  ];
}

/** Traduções da cena (`locales/<idioma>` → `<id da cena>/…`), que ficariam órfãs sem ela. */
export function localeOps(doc: LogicalDocument, sceneId: string): Operation[] {
  return Object.entries(doc.locales ?? {}).flatMap(([lang, strings]) =>
    Object.keys(strings)
      .filter((k) => k.startsWith(`${sceneId}/`))
      .map((k) => ({ op: 'remove' as const, path: `/locales/${lang}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}` })),
  );
}
