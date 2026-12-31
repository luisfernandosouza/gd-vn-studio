import { describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { planSave } from '../document/logical-document';
import { MemoryFs } from '../project-manager/memory-fs';
import { runCommand } from '../scene-editor/commands';
import { addChapterGroup, moveScenes, deleteChapter, applyPreset, createChapter, deleteScene, duplicateScene, moveScene, removeChapterGroup, setChapterField, setOnExhausted, setSceneGroup, setSchedulingField } from './commands';
import { detectPreset, priorityLevel, PRESETS } from './model';

function makeStore(): DocumentStore {
  const doc = {
    project: { chapters: ['c1'], exclusive_groups: [{ id: 'global_g' }] }, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: { c1: { id: 'c1', title: 'Um', entry_scene: 's1' }, c2: { id: 'c2', title: 'Dois' } },
    scenes: {
      s1: { id: 's1', chapter: 'c1', title: 'A', nodes: [{ id: 'n', type: 'end' }] },
      s2: { id: 's2', chapter: 'c1', title: 'B', nodes: [{ id: 'n', type: 'end' }], scheduling: { priority: 80, conditions: [{ variable: 'global.x', operator: 'equals', value: 1 }] } },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const sched = (s: DocumentStore, id: string) => (s.getState().doc.scenes[id] as { scheduling?: Record<string, unknown> }).scheduling;

describe('modelo', () => {
  it('detecta a predefinição e rotula a prioridade', () => {
    expect(detectPreset(undefined)).toBe('once');
    expect(detectPreset({ mode: 'manual' })).toBe('manual');
    expect(detectPreset({ priority: 500 })).toBe('important');
    expect(detectPreset({ priority: 50, max_plays: null, cooldown: 2 })).toBe('repeat');
    expect(detectPreset({ priority: 80 })).toBeNull();
    expect(priorityLevel(120)).toEqual({ key: 'normal', exact: false });
    expect(priorityLevel(900)).toEqual({ key: 'very_high', exact: true });
  });
});

describe('comandos do gerenciador', () => {
  it('cria capítulo e o põe na ordem do projeto; undo desfaz tudo num passo', () => {
    const s = makeStore();
    runCommand(s, createChapter, { id: 'c3', title: 'Três' });
    expect(s.getState().doc.project.chapters).toEqual(['c1', 'c3']);
    s.undo();
    expect(s.getState().doc.chapters.c3).toBeUndefined();
    expect(s.getState().doc.project.chapters).toEqual(['c1']);
  });

  it('predefinição preserva condições e grupos', () => {
    const s = makeStore();
    runCommand(s, applyPreset, { sceneId: 's2', preset: 'repeat' });
    expect(sched(s, 's2')).toMatchObject({ mode: 'scheduled', priority: 50, max_plays: null, cooldown: 2 });
    expect(sched(s, 's2')?.conditions).toHaveLength(1);
    runCommand(s, applyPreset, { sceneId: 's1', preset: 'important' });
    expect(sched(s, 's1')).toEqual(PRESETS.important);
    runCommand(s, applyPreset, { sceneId: 's1', preset: 'manual' });
    expect(sched(s, 's1')?.mode).toBe('manual');
  });

  it('edita campos avançados e apaga voltando ao padrão', () => {
    const s = makeStore();
    runCommand(s, setSchedulingField, { sceneId: 's1', field: 'cooldown', value: 3 });
    expect(sched(s, 's1')).toEqual({ cooldown: 3 });
    runCommand(s, setSchedulingField, { sceneId: 's1', field: 'cooldown', value: undefined });
    expect(sched(s, 's1')).toEqual({});
  });

  it('grupos: recusa id repetido (R015), vincula cenas e apagar tira das cenas', () => {
    const s = makeStore();
    expect(() => runCommand(s, addChapterGroup, { chapterId: 'c1', id: 'global_g' })).toThrow(/R015/);
    expect(() => runCommand(s, addChapterGroup, { chapterId: 'c1', id: 'Bad Name' })).toThrow();
    runCommand(s, addChapterGroup, { chapterId: 'c1', id: 'evening' });
    runCommand(s, setSceneGroup, { sceneId: 's2', group: 'evening', member: true });
    expect(sched(s, 's2')?.exclusive_groups).toEqual(['evening']);
    runCommand(s, removeChapterGroup, { chapterId: 'c1', id: 'evening' });
    expect(sched(s, 's2')?.exclusive_groups).toBeUndefined();
    expect((s.getState().doc.chapters.c1 as { exclusive_groups?: unknown }).exclusive_groups).toBeUndefined();
  });

  it('on_exhausted exige cena de reserva e a apaga ao sair de scene', () => {
    const s = makeStore();
    expect(() => runCommand(s, setOnExhausted, { chapterId: 'c1', value: 'scene' })).toThrow();
    runCommand(s, setOnExhausted, { chapterId: 'c1', value: 'scene', fallbackScene: 's2' });
    expect(s.getState().doc.chapters.c1).toMatchObject({ completion: { on_exhausted: 'scene', fallback_scene: 's2' } });
    runCommand(s, setOnExhausted, { chapterId: 'c1', value: 'end_game' });
    expect(s.getState().doc.chapters.c1).toMatchObject({ completion: { on_exhausted: 'end_game' } });
    expect((s.getState().doc.chapters.c1 as { completion: Record<string, unknown> }).completion.fallback_scene).toBeUndefined();
  });

  it('mover cena desfaz entry_scene (R014) e a leva para outro capítulo', () => {
    const s = makeStore();
    runCommand(s, moveScene, { sceneId: 's1', chapter: 'c2' });
    expect((s.getState().doc.scenes.s1 as { chapter: string }).chapter).toBe('c2');
    expect((s.getState().doc.chapters.c1 as { entry_scene?: string }).entry_scene).toBeUndefined();
    expect(() => runCommand(s, moveScene, { sceneId: 's1', chapter: 'nope' })).toThrow();
  });

  it('campo do capítulo cria objetos intermediários', () => {
    const s = makeStore();
    runCommand(s, setChapterField, { chapterId: 'c2', path: '/completion/on_exhausted', value: 'end_game' });
    expect(s.getState().doc.chapters.c2).toMatchObject({ completion: { on_exhausted: 'end_game' } });
  });
});

describe('apagar cena', () => {
  it('remove a cena, desfaz o vínculo de entrada do capítulo e o undo traz tudo de volta', () => {
    const s = makeStore();
    runCommand(s, deleteScene, { sceneId: 's1' });
    expect(s.getState().doc.scenes.s1).toBeUndefined();
    expect(s.getState().doc.chapters.c1!.entry_scene).toBeUndefined();
    s.undo();
    expect(s.getState().doc.scenes.s1).toBeDefined();
    expect(s.getState().doc.chapters.c1!.entry_scene).toBe('s1');
  });

  it('depois de gravada e reaberta, a cena apagada tem o arquivo removido do disco', () => {
    const s = makeStore();
    const doc0 = s.getState().doc;
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    const first = planSave(doc0, disk as never);
    expect([...first.writes.keys()].filter((k) => k.startsWith('scenes/'))).toHaveLength(2);
    runCommand(s, deleteScene, { sceneId: 's2' });
    const second = planSave(s.getState().doc, disk as never);
    expect(second.deletes.filter((k) => k.startsWith('scenes/'))).toHaveLength(1);
  });

  it('recusa apagar enquanto outra cena termina indo para ela', () => {
    const s = makeStore();
    s.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/0/then', value: { scene: 's2' } }] as never);
    expect(() => runCommand(s, deleteScene, { sceneId: 's2' })).toThrow(/terminam indo/);
  });
});

describe('a história continua ligada', () => {
  const next = (s: DocumentStore, id: string) => (s.getState().doc.chapters[id] as { next?: unknown }).next;

  it('capítulo novo entra depois do último; quem já segue ou encerra de propósito não muda', () => {
    const s = makeStore();
    runCommand(s, createChapter, { id: 'c3', title: 'Três' });
    expect(next(s, 'c2')).toEqual([{ chapter: 'c3', priority: 100 }]);
    expect(next(s, 'c1')).toBeUndefined();
    s.undo();
    expect([next(s, 'c2'), s.getState().doc.chapters.c3]).toEqual([undefined, undefined]);
    runCommand(s, setOnExhausted, { chapterId: 'c2', value: 'end_game' });
    runCommand(s, createChapter, { id: 'c4', title: 'Quatro' });
    expect(next(s, 'c2')).toBeUndefined();
  });

  it('apagar o capítulo do meio liga o anterior ao seguinte', () => {
    const s = makeStore();
    runCommand(s, createChapter, { id: 'c3', title: 'Três' });
    s.applyEdit([{ op: 'add', path: '/chapters/c1/next', value: [{ chapter: 'c2', priority: 100 }] }], { label: 'x' });
    runCommand(s, deleteChapter, { chapterId: 'c2', scenes: 'delete' });
    expect(next(s, 'c1')).toEqual([{ chapter: 'c3', priority: 100 }]);
  });

  it('mover sem levar a cena que chama desfaz só as ligações que quebrariam', () => {
    const s = makeStore();
    s.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/@n/then', value: { scene: 's2' } }] as never, { label: 'x' });
    runCommand(s, moveScenes, { sceneIds: ['s2'], chapter: 'c2', unlink: true });
    expect(s.getState().doc.scenes.s1).toMatchObject({ nodes: [{ then: 'schedule' }] });
    expect(s.getState().doc.scenes.s2).toMatchObject({ chapter: 'c2' });
    expect(s.getState().undoStack).toHaveLength(2);
  });

  it('apagar a cena leva as traduções dela', () => {
    const s = makeStore();
    s.applyEdit([{ op: 'add', path: '/locales/en', value: { 's2/n': 'Hi', 's1/n': 'Stay' } }] as never, { label: 'x' });
    runCommand(s, deleteScene, { sceneId: 's2' });
    expect(s.getState().doc.locales.en).toEqual({ 's1/n': 'Stay' });
    s.undo();
    expect(s.getState().doc.locales.en).toEqual({ 's1/n': 'Stay', 's2/n': 'Hi' });
  });
});

describe('apagar capítulo (F4.2)', () => {
  function withTwo(): DocumentStore {
    const s = makeStore();
    s.applyEdit(
      [
        { op: 'add', path: '/chapters/c2/next', value: [{ chapter: 'c1' }, { chapter: 'c2' }] },
        { op: 'add', path: '/chapters/c1/next', value: [{ chapter: 'c2' }] },
        { op: 'add', path: '/chapters/c1/exclusive_groups', value: [{ id: 'g1' }] },
        { op: 'add', path: '/scenes/s2/scheduling/exclusive_groups', value: ['g1'] },
        { op: 'add', path: '/project/chapters/-', value: 'c2' },
        { op: 'add', path: '/project/start_chapter', value: 'c1' },
      ],
      { label: 'x' },
    );
    return s;
  }
  const d = (s: DocumentStore) => s.getState().doc as LogicalDocument & { project: { chapters: string[]; start_chapter: string } };

  it('apaga o capítulo e as cenas dele, limpa ordem, next e muda o capítulo inicial; undo volta tudo', () => {
    const s = withTwo();
    s.run(deleteChapter, { chapterId: 'c1', scenes: 'delete' });
    expect(d(s).chapters.c1).toBeUndefined();
    expect(d(s).scenes.s1).toBeUndefined();
    expect(d(s).scenes.s2).toBeUndefined();
    expect(d(s).project.chapters).toEqual(['c2']);
    expect(d(s).project.start_chapter).toBe('c2');
    expect((d(s).chapters.c2 as { next: unknown }).next).toEqual([{ chapter: 'c2' }]);
    s.undo();
    expect(d(s).chapters.c1).toBeDefined();
    expect(d(s).scenes.s1).toBeDefined();
    expect(d(s).project.chapters).toEqual(['c1', 'c2']);
    expect(d(s).project.start_chapter).toBe('c1');
  });

  it('com "global" as cenas ficam sem capítulo e perdem os grupos do capítulo', () => {
    const s = withTwo();
    s.run(deleteChapter, { chapterId: 'c1', scenes: 'global' });
    expect(d(s).scenes.s1).toMatchObject({ chapter: null });
    expect(d(s).scenes.s2).toMatchObject({ chapter: null });
    expect((d(s).scenes.s2 as { scheduling: Record<string, unknown> }).scheduling.exclusive_groups).toBeUndefined();
  });

  it('remove `next` inteiro quando só apontava para o apagado', () => {
    const s = withTwo();
    s.run(deleteChapter, { chapterId: 'c2', scenes: 'delete' });
    expect((d(s).chapters.c1 as { next?: unknown }).next).toBeUndefined();
    expect(d(s).project.chapters).toEqual(['c1']);
  });

  it('recusa apagar o último capítulo e cena apagada que outra cena usa como destino', () => {
    const s = makeStore();
    s.run(deleteChapter, { chapterId: 'c2', scenes: 'delete' });
    expect(() => s.run(deleteChapter, { chapterId: 'c1', scenes: 'delete' })).toThrow(/pelo menos um capítulo/);
    const t = withTwo();
    t.applyEdit([{ op: 'add', path: '/scenes/g', value: { id: 'g', chapter: null, title: 'G', nodes: [{ id: 'n', type: 'end', then: { scene: 's1' } }] } }], { label: 'x' });
    expect(() => t.run(deleteChapter, { chapterId: 'c1', scenes: 'delete' })).toThrow(/terminam indo/);
    expect(() => t.run(deleteChapter, { chapterId: 'c1', scenes: 'global' })).not.toThrow();
  });
});

type CopyNode = { id: string; next?: string; options: { id: string; goto?: string }[]; on_result: { outcomes: Record<string, string> }; on_error?: string; cases: { id: string; goto: string }[]; else?: string; params: unknown };

describe('duplicateScene (F3.11)', () => {
  const graph = {
    id: 'orig', chapter: 'c1', title: 'Original', start: 'b',
    nodes: [
      { id: 'a', type: 'line', text: 'oi', next: 'c' },
      { id: 'b', type: 'choice', options: [{ id: 'o1', text: 'x', goto: 'c' }, { id: 'o2', text: 'y' }] },
      { id: 'c', type: 'plugin', activity: 'fishing.game', params: { id: 'a' }, on_result: { outcomes: { won: 'a', lost: 'd' } }, on_error: 'd' },
      { id: 'd', type: 'branch', cases: [{ id: 'k1', conditions: [], goto: 'a' }], else: 'e' },
      { id: 'e', type: 'end' },
    ],
  };
  const dup = () => {
    const s = makeStore();
    s.applyEdit([{ op: 'add', path: '/scenes/orig', value: graph }], { label: 'x', autoTest: true });
    let n = 0;
    runCommand(s, duplicateScene, { sceneId: 'orig', newId: 'copia', title: 'Original (cópia)', makeId: () => `novo${++n}` });
    return s;
  };

  it('copia a cena com ids novos e reaponta tudo para dentro da cópia, sem mexer no original', () => {
    const s = dup();
    const copy = s.getState().doc.scenes.copia as { id: string; title: string; chapter: string; start: string; nodes: CopyNode[] };
    expect(copy).toMatchObject({ id: 'copia', title: 'Original (cópia)', chapter: 'c1' });
    const ids = copy.nodes.map((n) => n.id as string);
    expect(new Set(ids).size).toBe(5);
    expect(ids.every((id) => id.startsWith('novo'))).toBe(true);
    const [a, b, c, d] = copy.nodes;
    expect(copy.start).toBe(b!.id);
    expect(a!.next).toBe(c!.id);
    expect(b!.options[0]!.goto).toBe(c!.id);
    expect(c!.on_result.outcomes).toEqual({ won: a!.id, lost: d!.id });
    expect(c!.on_error).toBe(d!.id);
    expect(d!.cases[0]!.goto).toBe(a!.id);
    expect(d!.else).toBe(ids[4]);
    // itens ganham id novo; `id` dentro de params de plugin é dado do autor e fica
    expect(b!.options.map((o: { id: string }) => o.id).every((id: string) => id.startsWith('novo'))).toBe(true);
    expect(c!.params).toEqual({ id: 'a' });
    expect((s.getState().doc.scenes.orig as { nodes: { id: string }[] }).nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('não vira entry_scene de ninguém e Ctrl+Z remove a cópia num passo', () => {
    const s = dup();
    expect((s.getState().doc.chapters.c1 as { entry_scene?: string }).entry_scene).toBe('s1');
    s.undo();
    expect(s.getState().doc.scenes.copia).toBeUndefined();
  });
});

