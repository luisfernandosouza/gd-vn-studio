/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileProject } from '../../../cli/src/bundle/compile';
import { canonicalize } from '../../../cli/src/bundle/jcs';
import { readProjectInput } from '../../preview/project-input';
import { PLUGIN_DIR, PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { createDocumentStore, loadLogicalDocument, type Operation } from '../document';
import { openProject } from '../project-manager/open';
import { runCommand } from '../scene-editor/commands';
import type { Json } from '../scene-editor/nodes';
import { addChapterGroup, applyPreset, setChapterField, setOnExhausted, setSchedulingField, setSceneGroup } from './commands';

/**
 * Aceite do M6-04: o capítulo 1 da demo, montado só com os comandos do gerenciador (sem editar JSON),
 * dá o mesmo bundle (mesmo `content_hash`) que o capítulo original.
 */
describe('aceite do M6-04: montar o capítulo 1 da demo', () => {
  it('dá o mesmo bundle', async () => {
    const fs = demoMemoryFs();
    const reference = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc, disk } = await loadLogicalDocument(fs, opened.project);
    const store = createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });

    const chapter = structuredClone(doc.chapters[doc.project.start_chapter as string]) as Json;
    const id = chapter.id as string;
    const ch1Scenes = (Object.values(doc.scenes) as Json[]).filter((s) => s.chapter === id);
    expect(ch1Scenes).toHaveLength(4);
    const schedulings = new Map(ch1Scenes.map((s) => [s.id as string, structuredClone(s.scheduling) as Json]));

    // o autor esvazia o capítulo e o agendamento de cada cena
    const wipe: Operation[] = [];
    for (const key of ['variables', 'entry_scene', 'exclusive_groups', 'completion', 'next', 'scheduler']) if (key in chapter) wipe.push({ op: 'remove', path: `/chapters/${id}/${key}` });
    for (const s of ch1Scenes) if (s.scheduling) wipe.push({ op: 'remove', path: `/scenes/${s.id as string}/scheduling` });
    store.applyEdit(wipe, { label: 'esvaziar', autoTest: true });

    // capítulo: abertura, variável, grupo, fim e próximo capítulo
    const set = (path: string, value: unknown) => runCommand(store, setChapterField, { chapterId: id, path, value });
    set('/variables', chapter.variables);
    set('/entry_scene', chapter.entry_scene);
    const group = (chapter.exclusive_groups as { id: string; description: string }[])[0]!;
    runCommand(store, addChapterGroup, { chapterId: id, id: group.id, description: group.description });
    set('/completion/conditions', (chapter.completion as Json).conditions);
    runCommand(store, setOnExhausted, { chapterId: id, value: 'scene', fallbackScene: (chapter.completion as Json).fallback_scene as string });
    set('/next', chapter.next);

    // cenas: predefinição e depois o que o painel Avançado ajusta
    for (const s of ch1Scenes) {
      const sceneId = s.id as string;
      const want = schedulings.get(sceneId) as Json | undefined;
      if (!want) continue;
      const field = (f: string, v: unknown) => runCommand(store, setSchedulingField, { sceneId, field: f as 'mode', value: v });
      if (want.mode === 'manual') runCommand(store, applyPreset, { sceneId, preset: 'manual' });
      for (const f of ['priority', 'conditions', 'max_plays', 'cooldown', 'weight', 'order'])
        if (f in want) field(f, want[f]);
      for (const g of (want.exclusive_groups ?? []) as string[]) runCommand(store, setSceneGroup, { sceneId, group: g, member: true });
    }

    expect(store.getState().doc.chapters[id]).toEqual(chapter);
    for (const s of ch1Scenes) expect((store.getState().doc.scenes[s.id as string] as Json).scheduling, s.title as string).toEqual(schedulings.get(s.id as string));
    await store.flush();
    await store.dispose();
    const rebuilt = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    expect(canonicalize(rebuilt.bundle as never)).toBe(canonicalize(reference.bundle as never));
    expect(rebuilt.bundle.content_hash).toBe(reference.bundle.content_hash);
  });
});
