/// <reference types="node" />
// @vitest-environment node
import { lab } from './label';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { VNError } from './errors';
import { cloneDiskState, loadLogicalDocument, planSave, commitSave, type LogicalDocument } from './logical-document';
import { applyPatch, deepEqual, withTests, type Operation } from './patch';
import { createDocumentStore, type Command } from './store';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function demo() {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, '/demo');
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const result = await openProject(fs, '/demo');
  if (result.status !== 'opened') throw new Error('demo não abriu');
  const loaded = await loadLogicalDocument(fs, result.project);
  return { fs, opened: result.project, ...loaded };
}

const sceneId = '019a7a00-1388-7f6b-b667-94bbd1305982';
const err = (fn: () => unknown): VNError => {
  try {
    fn();
  } catch (e) {
    return e as VNError;
  }
  throw new Error('não lançou');
};

const sample = () => ({
  project: { id: 'p', build: { signing: { key: 'x' } } },
  variables: { global: [{ key: 'money', type: 'int', access: { r: 1 } }, { key: 'luck', type: 'int' }] },
  plugins: { 'a.b': { version: '1' } },
  scenes: { s1: { id: 's1', nodes: [{ id: 'n1', text: 'a' }, { id: 'n2', text: 'b' }] } },
});

describe('applyPatch', () => {
  it('resolve @<id> e insere antes do elemento ou no fim', () => {
    const r = applyPatch(sample(), [
      { op: 'add', path: '/scenes/s1/nodes/@n2', value: { id: 'n3', text: 'c' } },
      { op: 'add', path: '/scenes/s1/nodes/-', value: { id: 'n4', text: 'd' } },
    ]);
    expect(r.doc.scenes.s1.nodes.map((n: { id: string }) => n.id)).toEqual(['n1', 'n3', 'n2', 'n4']);
    expect(r.forward.map((o) => (o as { path: string }).path)).toEqual(['/scenes/s1/nodes/1', '/scenes/s1/nodes/3']);
  });

  it('endereça definições de variável por @<key>', () => {
    const doc = sample();
    const ops = withTests(doc, [{ op: 'replace', path: '/variables/global/@luck/type', value: 'float' }]);
    expect(applyPatch(doc, ops).doc.variables.global[1]?.type).toBe('float');
  });

  it('withTests lê cada valor no estado deixado pelas operações anteriores e não altera o documento', () => {
    const doc = sample();
    const before = structuredClone(doc);
    const ops = withTests(doc, [
      { op: 'add', path: '/scenes/s1/nodes/@n1', value: { id: 'n0', text: 'z' } },
      { op: 'replace', path: '/scenes/s1/nodes/0/text', value: 'zz' },
      { op: 'replace', path: '/scenes/s1/nodes/0/text', value: 'zzz' },
      { op: 'move', from: '/scenes/s1/nodes/@n2', path: '/scenes/s1/nodes/0' },
      { op: 'remove', path: '/scenes/s1/nodes/@n2' },
    ]);
    expect(ops.filter((o) => o.op === 'test')).toEqual([
      { op: 'test', path: '/scenes/s1/nodes/0/text', value: 'z' },
      { op: 'test', path: '/scenes/s1/nodes/@n2', value: { id: 'n2', text: 'b' } },
    ]);
    expect(doc).toEqual(before);
    expect(applyPatch(doc, ops).doc.scenes.s1.nodes).toEqual([{ id: 'n0', text: 'zzz' }, { id: 'n1', text: 'a' }]);
  });

  it('exige test antes de replace, remove e move', () => {
    for (const op of [
      { op: 'replace', path: '/scenes/s1/nodes/@n1/text', value: 'x' },
      { op: 'remove', path: '/scenes/s1/nodes/@n1' },
      { op: 'move', from: '/scenes/s1/nodes/@n1', path: '/scenes/s1/nodes/-' },
    ] as Operation[]) {
      expect(err(() => applyPatch(sample(), [op])).code).toBe('INVALID_PATCH');
    }
  });

  it('recusa o patch inteiro com CONFLICT quando o test não confere', () => {
    const doc = sample();
    const e = err(() =>
      applyPatch(doc, [
        { op: 'add', path: '/project/title', value: 't' },
        { op: 'test', path: '/scenes/s1/nodes/@n1/text', value: 'outro' },
        { op: 'replace', path: '/scenes/s1/nodes/@n1/text', value: 'x' },
      ]),
    );
    expect(e.code).toBe('CONFLICT');
    expect(doc.project).not.toHaveProperty('title');
  });

  it('inverte add, replace, remove, move e copy', () => {
    const doc = sample();
    const ops: Operation[] = [
      { op: 'add', path: '/project/title', value: 'T' },
      { op: 'add', path: '/scenes/s1/nodes/@n1', value: { id: 'n0', text: 'z' } },
      { op: 'test', path: '/scenes/s1/nodes/@n2/text', value: 'b' },
      { op: 'replace', path: '/scenes/s1/nodes/@n2/text', value: 'B' },
      { op: 'test', path: '/scenes/s1/nodes/@n1', value: { id: 'n1', text: 'a' } },
      { op: 'move', from: '/scenes/s1/nodes/@n1', path: '/scenes/s1/nodes/-' },
      { op: 'copy', from: '/scenes/s1/nodes/0', path: '/scenes/s1/nodes/-' },
      { op: 'test', path: '/variables/global/@luck', value: { key: 'luck', type: 'int' } },
      { op: 'remove', path: '/variables/global/@luck' },
    ];
    const r = applyPatch(doc, ops);
    expect(deepEqual(r.doc, doc)).toBe(false);
    const back = applyPatch(r.doc, r.inverse);
    expect(deepEqual(back.doc, doc)).toBe(true);
    expect(deepEqual(applyPatch(back.doc, r.forward).doc, r.doc)).toBe(true);
  });

  it('o inverso também respeita a regra do test', () => {
    const r = applyPatch(sample(), withTests(sample(), [{ op: 'remove', path: '/scenes/s1/nodes/@n1' }]));
    expect(() => applyPatch(r.doc, r.inverse)).not.toThrow();
    expect(err(() => applyPatch({ x: 1 }, r.inverse)).code).toMatch(/CONFLICT|NOT_FOUND/);
  });

  it('plugins não tocam os ponteiros proibidos', () => {
    const forbidden: Operation[] = [
      { op: 'add', path: '/plugins/x.y', value: {} },
      { op: 'test', path: '/plugins/a.b/version', value: '1' },
      { op: 'add', path: '/project/build/target', value: 'x' },
      { op: 'add', path: '/project/runtime', value: {} },
      { op: 'add', path: '/project/id', value: 'z' },
      { op: 'add', path: '/project/format_version', value: '1.0.0' },
      { op: 'add', path: '/variables/global/@luck/access', value: {} },
      { op: 'add', path: '/variables/global/-', value: { key: 'k', type: 'int', access: {} } },
      { op: 'move', from: '/project', path: '/scenes/copia' },
    ];
    for (const op of forbidden) expect(err(() => applyPatch(sample(), [op], { source: 'plugin' })).code).toBe('FORBIDDEN_PATH');
    expect(() => applyPatch(sample(), [{ op: 'add', path: '/project/title', value: 'ok' }], { source: 'plugin' })).not.toThrow();
    expect(() => applyPatch(sample(), forbidden.slice(0, 1))).not.toThrow(); // o Studio pode
  });

  it('entidade nova precisa carregar o id da chave', () => {
    expect(err(() => applyPatch(sample(), [{ op: 'add', path: '/scenes/s2', value: { id: 'outro', nodes: [] } }])).code).toBe('INVALID_PATCH');
    expect(() => applyPatch(sample(), [{ op: 'add', path: '/scenes/s2', value: { id: 's2', nodes: [] } }])).not.toThrow();
  });
});

describe('documento lógico e gravação', () => {
  it('abrir e gravar sem editar não grava nada, e a regravação total mantém o conteúdo da demo', async () => {
    const { fs, doc, disk } = await demo();
    expect(Object.keys(doc.scenes)).toContain(sceneId);
    expect(Object.keys(doc.locales)).toEqual(['en']);
    const plan = planSave(doc, cloneDiskState(disk));
    expect([...plan.writes.keys(), ...plan.deletes]).toEqual([]);
    // e a serialização reproduz os arquivos: forçar a regravação de tudo
    const forced = cloneDiskState(disk);
    forced.savedRefs.clear();
    const all = planSave(structuredClone(doc), forced);
    // Arquivos escritos à mão na demo (JSON compacto, sem $schema) são regravados no formato do Studio,
    // mas com o mesmo conteúdo.
    const noSchema = (text: string) => {
      const { $schema: _s, ...rest } = JSON.parse(text) as Record<string, unknown>;
      void _s;
      return rest;
    };
    for (const [rel, text] of all.writes) expect(noSchema(text)).toEqual(noSchema(fs.files.get(`/demo/${rel}`) as string));
    expect(all.writes.size).toBeGreaterThan(0);
  });

  it('grava só o arquivo editado, no caminho de origem (campo que não é título nem capítulo)', async () => {
    const { fs, opened, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/note`, value: 'Rever o ritmo' }]);
    const before = new Map(fs.files);
    await store.flush();
    const changed = [...fs.files].filter(([k, v]) => before.get(k) !== v).map(([k]) => k);
    expect(changed).toHaveLength(1);
    expect(opened.entities.scenes.some((f) => changed[0] === `/demo/${f}`)).toBe(true);
    expect(JSON.parse(fs.files.get(changed[0] as string) as string).note).toBe('Rever o ritmo');
    expect(store.getState().saveStatus).toBe('saved');
  });

  it('cria, move de capítulo e apaga arquivos de entidades; traduções vão para o arquivo da tabela', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/p', title: 'Teste', defaultLocale: 'en' });
    const opened = await openProject(fs, '/p');
    if (opened.status !== 'opened') throw new Error();
    const { doc, disk } = await loadLogicalDocument(fs, opened.project);
    const store = createDocumentStore({ fs, root: '/p', doc, disk });
    const ch = Object.keys(doc.chapters)[0] as string;
    const id = '019a7a00-0000-7000-8000-000000000001';
    store.applyEdit([
      { op: 'add', path: `/scenes/${id}`, value: { id, chapter: ch, title: 'Praia', nodes: [] } },
      { op: 'add', path: '/locales/en', value: {} },
      { op: 'add', path: `/locales/en/${id}~1n1`, value: 'Hi' },
      { op: 'add', path: '/locales/en/ui~1title~1btn', value: 'Start' },
    ]);
    await store.flush();
    expect(fs.files.has('/p/scenes/chapter_1/praia.json')).toBe(true);
    expect(JSON.parse(fs.files.get(`/p/locales/en/scenes/${id}.json`) as string)).toMatchObject({ locale: 'en', strings: { [`${id}/n1`]: 'Hi' } });
    expect(fs.files.has('/p/locales/en/ui/title.json')).toBe(true);
    store.undo();
    await store.flush();
    expect(fs.files.has('/p/scenes/chapter_1/praia.json')).toBe(false);
    expect(fs.files.has(`/p/locales/en/scenes/${id}.json`)).toBe(false);
    expect(fs.files.has('/p/locales/en/ui/title.json')).toBe(false);
  });

  it('um fechamento forçado no meio da gravação é refeito na abertura', async () => {
    const { fs, opened, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/title`, value: 'Salvo' }]);
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Jogo' }]);
    // simula a queda: o diário foi gravado, mas só o primeiro arquivo chegou ao disco
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    const realWrite = fs.writeText.bind(fs);
    let writes = 0;
    fs.writeText = async (p, t) => {
      if (writes++ === 2) throw new Error('queda de energia');
      return realWrite(p, t);
    };
    await expect(commitSave(fs, '/demo', plan, cloneDiskState(disk))).rejects.toThrow('queda');
    fs.writeText = realWrite;
    const reopened = await loadLogicalDocument(fs, opened);
    expect(reopened.doc.project.title).toBe('Jogo');
    expect((reopened.doc.scenes[sceneId] as { title: string }).title).toBe('Salvo');
    expect(fs.files.has('/demo/.vnstudio/journal.json')).toBe(false);
  });
});

async function reopen(fs: MemoryFs) {
  const again = await openProject(fs, '/demo');
  if (again.status !== 'opened') throw new Error('não reabriu');
  return again.project;
}

describe('renomear o arquivo com o título e o capítulo (F4.11, #314)', () => {
  const chapterOfScene = (doc: LogicalDocument): string => (doc.scenes[sceneId] as unknown as { chapter: string }).chapter;

  it('mudar o título da cena grava o arquivo novo e apaga o antigo no mesmo lote, com o mesmo id', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const oldRel = disk.entityFiles.get(`scenes/${sceneId}`) as string;
    store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/title`, value: 'Chegada ao Farol' }]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    const folder = oldRel.slice(0, oldRel.lastIndexOf('/'));
    expect([...plan.writes.keys()]).toEqual([`${folder}/chegada_ao_farol.json`]);
    expect(plan.deletes).toEqual([oldRel]);
    await store.flush();
    expect(fs.files.has(`/demo/${oldRel}`)).toBe(false);
    expect(fs.files.has(`/demo/${folder}/chegada_ao_farol.json`)).toBe(true);
    // reabrir lê a cena renomeada pelo mesmo id
    const reopened = await loadLogicalDocument(fs, await reopen(fs));
    expect((reopened.doc.scenes[sceneId] as unknown as { title: string }).title).toBe('Chegada ao Farol');
    // salvar de novo sem editar não renomeia nem grava nada
    expect(planSave(reopened.doc, cloneDiskState(reopened.disk))).toEqual({ writes: new Map(), deletes: [] });
  });

  it('o nome não muda quando o título não muda, nem em edições de outros campos', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/note`, value: 'x' }]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    expect(plan.deletes).toEqual([]);
    expect([...plan.writes.keys()]).toEqual([disk.entityFiles.get(`scenes/${sceneId}`)]);
  });

  it('mover a cena de capítulo muda o arquivo para a pasta do outro capítulo', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const from = chapterOfScene(doc);
    const to = Object.keys(doc.chapters).find((c) => c !== from) as string;
    const oldRel = disk.entityFiles.get(`scenes/${sceneId}`) as string;
    const target = (disk.entityFiles.get(`chapters/${to}`) as string).slice('chapters/'.length, -'.json'.length);
    store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/chapter`, value: to }]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    expect(plan.deletes).toEqual([oldRel]);
    const [written] = [...plan.writes.keys()];
    expect(written?.startsWith(`scenes/${target}/`)).toBe(true);
  });

  it('renomear o capítulo renomeia o arquivo dele e leva as cenas para a pasta nova', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const chapter = chapterOfScene(doc);
    const chapterRel = disk.entityFiles.get(`chapters/${chapter}`) as string;
    const inChapter = Object.keys(doc.scenes).filter((id) => (doc.scenes[id] as unknown as { chapter: string }).chapter === chapter);
    store.applyEdit([{ op: 'add', path: `/chapters/${chapter}/title`, value: 'Um Verão Inteiro' }]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    expect(plan.deletes).toContain(chapterRel);
    expect(plan.writes.has('chapters/um_verao_inteiro.json')).toBe(true);
    for (const id of inChapter) {
      expect(plan.deletes).toContain(disk.entityFiles.get(`scenes/${id}`));
    }
    expect([...plan.writes.keys()].filter((k) => k.startsWith('scenes/um_verao_inteiro/'))).toHaveLength(inChapter.length);
    await store.flush();
    const reopened = await loadLogicalDocument(fs, await reopen(fs));
    expect(Object.keys(reopened.doc.scenes).sort()).toEqual(Object.keys(doc.scenes).sort());
    expect(fs.files.has(`/demo/${chapterRel}`)).toBe(false);
  });

  it('dois títulos iguais não colidem no mesmo arquivo', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const same = Object.keys(doc.scenes).filter((id) => (doc.scenes[id] as unknown as { chapter: string }).chapter === chapterOfScene(doc));
    const [a, b] = same;
    if (!a || !b) throw new Error('a demo deveria ter duas cenas no capítulo');
    store.applyEdit([
      { op: 'add', path: `/scenes/${a}/title`, value: 'Igual' },
      { op: 'add', path: `/scenes/${b}/title`, value: 'Igual' },
    ]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    const names = [...plan.writes.keys()].map((k) => k.split('/').pop());
    expect(names.sort()).toEqual(['igual.json', 'igual_2.json']);
  });

  it('um nome liberado por uma cena é reaproveitado por outra no mesmo lote sem apagar o arquivo novo', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const same = Object.keys(doc.scenes).filter((id) => (doc.scenes[id] as unknown as { chapter: string }).chapter === chapterOfScene(doc));
    const [a, b] = same;
    if (!a || !b) throw new Error('a demo deveria ter duas cenas no capítulo');
    store.applyEdit([{ op: 'add', path: `/scenes/${a}/title`, value: 'Alfa' }]);
    await store.flush();
    store.applyEdit([
      { op: 'add', path: `/scenes/${a}/title`, value: 'Beta' },
      { op: 'add', path: `/scenes/${b}/title`, value: 'Alfa' },
    ]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    for (const rel of plan.deletes) expect(plan.writes.has(rel)).toBe(false);
    await store.flush();
    const reopened = await loadLogicalDocument(fs, await reopen(fs));
    expect(Object.keys(reopened.doc.scenes).sort()).toEqual(Object.keys(doc.scenes).sort());
    expect((reopened.doc.scenes[a] as unknown as { title: string }).title).toBe('Beta');
    expect((reopened.doc.scenes[b] as unknown as { title: string }).title).toBe('Alfa');
  });

  it('cena apagada cujo nome é reaproveitado por outra no mesmo lote mantém o arquivo novo', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const same = Object.keys(doc.scenes).filter((id) => (doc.scenes[id] as unknown as { chapter: string }).chapter === chapterOfScene(doc));
    const [a, b] = same;
    if (!a || !b) throw new Error('a demo deveria ter duas cenas no capítulo');
    store.applyEdit([{ op: 'add', path: `/scenes/${a}/title`, value: 'Alfa' }]);
    await store.flush();
    store.applyEdit([
      { op: 'test', path: `/scenes/${a}`, value: store.getState().doc.scenes[a] },
      { op: 'remove', path: `/scenes/${a}` },
      { op: 'add', path: `/scenes/${b}/title`, value: 'Alfa' },
    ]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    for (const rel of plan.deletes) expect(plan.writes.has(rel)).toBe(false);
    await store.flush();
    const reopened = await loadLogicalDocument(fs, await reopen(fs));
    expect(reopened.doc.scenes[a]).toBeUndefined();
    expect((reopened.doc.scenes[b] as unknown as { title: string }).title).toBe('Alfa');
  });

  it('capítulo renomeado para o nome de outro capítulo liberado no lote não perde arquivos', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const [c1, c2] = Object.keys(doc.chapters);
    if (!c1 || !c2) throw new Error('a demo deveria ter dois capítulos');
    store.applyEdit([{ op: 'add', path: `/chapters/${c1}/title`, value: 'Alfa' }]);
    await store.flush();
    store.applyEdit([
      { op: 'add', path: `/chapters/${c1}/title`, value: 'Beta' },
      { op: 'add', path: `/chapters/${c2}/title`, value: 'Alfa' },
    ]);
    const plan = planSave(store.getState().doc, cloneDiskState(disk));
    for (const rel of plan.deletes) expect(plan.writes.has(rel)).toBe(false);
    await store.flush();
    const reopened = await loadLogicalDocument(fs, await reopen(fs));
    expect(Object.keys(reopened.doc.scenes).sort()).toEqual(Object.keys(doc.scenes).sort());
    expect(Object.keys(reopened.doc.chapters).sort()).toEqual(Object.keys(doc.chapters).sort());
  });
});

describe('undo/redo e autosave', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const rename: Command<{ id: string; title: string }> = {
    id: 'scene.rename',
    label: ({ title }) => `Renomear cena para ${title}`,
    build: (_doc, { id, title }) => [{ op: 'replace', path: `/scenes/${id}/title`, value: title }],
  };

  it('todo comando desfaz e refaz, e o documento volta exatamente igual', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const first = store.getState().doc;
    const nodes = `/scenes/${sceneId}/nodes`;
    const nodeId = (doc.scenes[sceneId] as unknown as { nodes: { id: string }[] }).nodes[0]?.id as string;
    store.run(rename, { id: sceneId, title: 'A' });
    store.applyEdit([{ op: 'add', path: `${nodes}/@${nodeId}`, value: { id: '019a7a00-0000-7000-8000-0000000000aa', type: 'line', text: 'oi' } }]);
    store.applyEdit([{ op: 'move', from: `${nodes}/@${nodeId}`, path: `${nodes}/-` }], { autoTest: true });
    store.applyEdit([{ op: 'remove', path: `/variables/global/0` }], { autoTest: true });
    const last = store.getState().doc;
    expect(store.getState().undoStack).toHaveLength(4);
    while (store.canUndo()) store.undo();
    expect(deepEqual(store.getState().doc, first)).toBe(true);
    while (store.canRedo()) store.redo();
    expect(deepEqual(store.getState().doc, last)).toBe(true);
    expect(store.undo()?.label).toEqual(lab('edit'));
  });

  it('uma edição nova limpa o redo; edições do mesmo campo em sequência viram um passo', async () => {
    const { fs, doc, disk } = await demo();
    let t = 1000;
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, now: () => t });
    const path = `/scenes/${sceneId}/title`;
    for (const title of ['A', 'Ab', 'Abc']) {
      store.applyEdit([{ op: 'add', path, value: title }], { coalesceKey: 'title', label: 'Digitar título' });
      t += 100;
    }
    expect(store.getState().undoStack).toHaveLength(1);
    store.undo();
    expect((store.getState().doc.scenes[sceneId] as { title?: string }).title).toBe((doc.scenes[sceneId] as { title?: string }).title);
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'x' }]);
    expect(store.canRedo()).toBe(false);
  });

  it('gravar sem nada pendente não desliga o autosave (#412)', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveDelayMs: 1e9 });
    await store.flush();
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Depois do flush' }], { label: 'título' });
    await store.flush();
    expect(store.getState().saveStatus).toBe('saved');
    expect(JSON.parse(fs.files.get('/demo/project.json')!).title).toBe('Depois do flush');
  });

  it('grava em até 2 s depois da edição e nada se perde ao fechar logo em seguida', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Rápido' }]);
    expect(store.getState().saveStatus).toBe('dirty');
    expect(fs.files.get('/demo/project.json')).not.toContain('Rápido');
    await vi.advanceTimersByTimeAsync(2000);
    expect(fs.files.get('/demo/project.json')).toContain('Rápido');
    expect(store.getState().saveStatus).toBe('saved');
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Última' }]);
    await store.dispose();
    expect(fs.files.get('/demo/project.json')).toContain('Última');
  });

  it('arquivo mudado por outro programa: não sobrescreve, pergunta e guarda a versão não escolhida', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveDelayMs: 1e9 });
    const original = fs.files.get('/demo/project.json')!;
    // só o fim de linha mudou (Git no Windows): não é conflito
    fs.files.set('/demo/project.json', original.replace(/\n/g, '\r\n'));
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Um' }]);
    await store.flush();
    expect(store.getState().saveStatus).toBe('saved');

    const outside = original.replace(/"title": "[^"]*"/, '"title": "De fora"');
    fs.files.set('/demo/project.json', outside);
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Dois' }]);
    await store.flush();
    expect(fs.files.get('/demo/project.json')).toBe(outside);
    expect(store.getState()).toMatchObject({ saveStatus: 'error', conflict: { files: [{ rel: 'project.json' }] } });

    const dir = await store.resolveConflict('studio');
    expect(store.getState()).toMatchObject({ saveStatus: 'saved', conflict: null });
    expect(fs.files.get('/demo/project.json')).toContain('"Dois"');
    expect(fs.files.get(`/demo/${dir}/project.json`)).toBe(outside);

    fs.files.set('/demo/project.json', outside);
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Três' }]);
    await store.flush();
    const kept = await store.resolveConflict('disk');
    expect(fs.files.get('/demo/project.json')).toBe(outside);
    expect(fs.files.get(`/demo/${kept}/project.json`)).toContain('"Três"');
    await store.dispose();
    expect(fs.files.get('/demo/project.json')).toBe(outside);
  });

  it('gravação que nunca responde vira erro com "Tentar de novo" e o autosave volta sozinho (#282)', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveTimeoutMs: 5000 });
    const realWrite = fs.writeText.bind(fs);
    fs.writeText = () => new Promise<void>(() => {});
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Travou' }]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getState().saveStatus).toBe('saving');
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().saveStatus).toBe('error');
    expect(store.getState().saveError).toMatch(/5/);
    fs.writeText = realWrite;
    await vi.advanceTimersByTimeAsync(2500);
    expect(store.getState().saveStatus).toBe('saved');
    expect(fs.files.get('/demo/project.json')).toContain('Travou');
  });

  it('gravação abandonada que volta depois não deixa o disco com a revisão antiga (#282)', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveTimeoutMs: 5000 });
    const realWrite = fs.writeText.bind(fs);
    const stuck: (() => Promise<void>)[] = [];
    let hang = true;
    fs.writeText = (path: string, text: string) => {
      if (!hang) return realWrite(path, text);
      // a escrita "nativa" fica pendurada e, quando destravar, grava o conteúdo antigo
      return new Promise<void>((resolve, reject) => stuck.push(() => realWrite(path, text).then(resolve, reject)));
    };
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Antigo' }]);
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().saveStatus).toBe('error');
    hang = false;
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Novo' }]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(store.getState().saveStatus).toBe('saved');
    expect(fs.files.get('/demo/project.json')).toContain('Novo');
    // a gravação abandonada destrava agora e regrava o texto antigo por cima
    for (const release of stuck.splice(0)) await release();
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.getState().saveStatus).toBe('saved');
    expect(fs.files.get('/demo/project.json')).toContain('Novo');
    expect(fs.files.get('/demo/project.json')).not.toContain('Antigo');
  });

  it('se a regravação completa falhar, a próxima tentativa ainda regrava tudo (#282)', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveTimeoutMs: 5000 });
    const realWrite = fs.writeText.bind(fs);
    const stuck: (() => Promise<void>)[] = [];
    let mode: 'hang' | 'ok' | 'fail' = 'hang';
    fs.writeText = (path: string, text: string) => {
      if (mode === 'ok') return realWrite(path, text);
      if (mode === 'fail') return Promise.reject(new Error('disco cheio'));
      return new Promise<void>((resolve, reject) => stuck.push(() => realWrite(path, text).then(resolve, reject)));
    };
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Antigo' }]);
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(5000);
    mode = 'ok';
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Novo' }]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(fs.files.get('/demo/project.json')).toContain('Novo');
    // a gravação abandonada destrava e escreve o texto antigo; a primeira regravação completa falha
    for (const release of stuck.splice(0)) await release();
    await vi.advanceTimersByTimeAsync(10);
    expect(fs.files.get('/demo/project.json')).toContain('Antigo');
    mode = 'fail';
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getState().saveStatus).toBe('error');
    mode = 'ok';
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().saveStatus).toBe('saved');
    expect(fs.files.get('/demo/project.json')).toContain('Novo');
    expect(fs.files.get('/demo/project.json')).not.toContain('Antigo');
  });

  it('falha ao gravar mantém o estado sujo e tenta de novo', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk });
    const realWrite = fs.writeText.bind(fs);
    fs.writeText = async () => {
      throw new Error('disco cheio');
    };
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Persistente' }]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(store.getState().saveStatus).toBe('error');
    expect(store.getState().saveError).toBe('disco cheio');
    fs.writeText = realWrite;
    await vi.advanceTimersByTimeAsync(2500);
    expect(store.getState().saveStatus).toBe('saved');
    expect(fs.files.get('/demo/project.json')).toContain('Persistente');
  });

  it('getDocument esconde a chave de assinatura dos plugins; o guard recusa o resultado inválido', async () => {
    const { fs, doc, disk } = await demo();
    const store = createDocumentStore({ fs, root: '/demo', doc, disk, guard: (next) => ((next.project as { title?: string }).title === 'ruim' ? 'título ruim' : null) });
    const build = store.getDocument('/project', 'plugin') as { build?: { signing?: unknown } };
    expect(build.build?.signing).toBeUndefined();
    expect(err(() => store.getDocument('/project/build/signing', 'plugin')).code).toBe('FORBIDDEN_PATH');
    expect(err(() => store.applyEdit([{ op: 'add', path: '/project/title', value: 'ruim' }])).code).toBe('VALIDATION_FAILED');
    expect(store.canUndo()).toBe(false);
    void (null as unknown as LogicalDocument);
  });
});
