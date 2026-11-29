/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { applyRetention, createPoint, historySize, listPoints, pointsToKeep, restorePoint, DAY_MS, type HistoryPoint } from './points';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const ROOT = '/demo';
const SCENE = '019a7a00-1388-7f6b-b667-94bbd1305982';

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function demo() {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, ROOT);
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  return fs;
}

async function openStore(fs: MemoryFs): Promise<{ store: DocumentStore; recovered: boolean }> {
  const result = await openProject(fs, ROOT);
  if (result.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk, recovered } = await loadLogicalDocument(fs, result.project);
  return { store: createDocumentStore({ fs, root: ROOT, doc, disk }), recovered };
}

const title = (fs: MemoryFs) => {
  const key = [...fs.files.keys()].find((k) => k === `${ROOT}/project.json`)!;
  return (JSON.parse(fs.files.get(key)!) as { title: string }).title;
};

describe('pontos do histórico', () => {
  it('guarda cada conteúdo uma vez e pontos seguidos só custam o que mudou', async () => {
    const fs = await demo();
    const a = await createPoint(fs, ROOT, { kind: 'auto', reason: 'session', now: () => 1000 });
    const objectsAfterFirst = [...fs.files.keys()].filter((k) => k.includes('/history/objects/')).length;
    expect(objectsAfterFirst).toBe(Object.keys(a.files).length);
    expect(Object.keys(a.files)).toContain('project.json');
    expect(Object.keys(a.files).some((f) => f.startsWith('.vnstudio') || f.startsWith('assets/'))).toBe(false);

    // automático idêntico ao último não cria ponto novo
    expect((await createPoint(fs, ROOT, { kind: 'auto', now: () => 2000 })).id).toBe(a.id);
    // nomeado sempre cria, e sem mudança não acrescenta nenhum objeto
    const named = await createPoint(fs, ROOT, { kind: 'named', name: 'Versão enviada para revisão', now: () => 3000 });
    expect(named.id).not.toBe(a.id);
    expect([...fs.files.keys()].filter((k) => k.includes('/history/objects/')).length).toBe(objectsAfterFirst);

    await fs.writeText(`${ROOT}/project.json`, `${fs.files.get(`${ROOT}/project.json`)}\n`);
    await createPoint(fs, ROOT, { kind: 'auto', now: () => 4000 });
    expect([...fs.files.keys()].filter((k) => k.includes('/history/objects/')).length).toBe(objectsAfterFirst + 1);
    expect((await listPoints(fs, ROOT)).map((p) => p.at)).toEqual([4000, 3000, 1000]);
    expect(await historySize(fs, ROOT)).toBeGreaterThan(0);
  });

  it('restaurar cria outro ponto, devolve o conteúdo e não apaga nada', async () => {
    const fs = await demo();
    const before = title(fs);
    const first = await createPoint(fs, ROOT, { kind: 'named', name: 'Início', now: () => 1000 });
    await fs.writeText(`${ROOT}/project.json`, fs.files.get(`${ROOT}/project.json`)!.replace(before, 'Outro título'));
    await fs.removeFile(`${ROOT}/ui/credits.json`);
    await fs.writeText(`${ROOT}/characters/nova.json`, '{"id":"x"}\n');
    const pointsBefore = (await listPoints(fs, ROOT)).length;

    const restored = await restorePoint(fs, ROOT, first.id, () => 2000);

    expect(title(fs)).toBe(before);
    expect(fs.files.has(`${ROOT}/ui/credits.json`)).toBe(true);
    expect(fs.files.has(`${ROOT}/characters/nova.json`)).toBe(false);
    expect(restored.kind).toBe('restore');
    expect(restored.restoredFrom).toBe(first.id);
    const points = await listPoints(fs, ROOT);
    // o estado de antes da restauração ficou guardado, e a restauração é um ponto novo
    expect(points.length).toBe(pointsBefore + 2);
    const safety = points.find((p) => p.reason === 'before-restore')!;
    expect(safety.files['project.json']).not.toBe(first.files['project.json']);
    // restaurar o ponto de segurança desfaz a restauração
    await restorePoint(fs, ROOT, safety.id, () => 3000);
    expect(title(fs)).toBe('Outro título');
    expect(fs.files.has(`${ROOT}/characters/nova.json`)).toBe(true);
  });

  it('retenção: nomeados e de build ficam; automáticos, 30 dias e depois um por semana', () => {
    const now = 100 * DAY_MS;
    const mk = (id: string, kind: HistoryPoint['kind'], daysAgo: number): HistoryPoint => ({ id, kind, at: now - daysAgo * DAY_MS, files: {} });
    const points = [
      mk('recente', 'auto', 1),
      mk('de-29-dias', 'auto', 29),
      mk('sem1-a', 'auto', 40),
      mk('sem1-b', 'auto', 39.5),
      mk('sem2', 'auto', 60),
      mk('nomeado-velho', 'named', 90),
      mk('build-velho', 'build', 90),
      mk('restauracao-velha', 'restore', 90),
    ];
    const keep = pointsToKeep(points, now);
    expect(keep.has('recente') && keep.has('de-29-dias')).toBe(true);
    expect(keep.has('nomeado-velho') && keep.has('build-velho') && keep.has('restauracao-velha')).toBe(true);
    // só um automático por semana, o mais recente
    const week1 = ['sem1-a', 'sem1-b'].filter((id) => keep.has(id));
    expect(week1).toEqual(['sem1-b']);
    expect(keep.has('sem2')).toBe(true);
  });

  it('a limpeza apaga os pontos que saíram e os objetos que ninguém usa mais', async () => {
    const fs = await demo();
    const now = 100 * DAY_MS;
    await createPoint(fs, ROOT, { kind: 'auto', now: () => now - 50 * DAY_MS });
    await fs.writeText(`${ROOT}/project.json`, `${fs.files.get(`${ROOT}/project.json`)}\n`);
    await createPoint(fs, ROOT, { kind: 'auto', now: () => now - 49 * DAY_MS });
    await createPoint(fs, ROOT, { kind: 'named', name: 'Final', now: () => now - 48 * DAY_MS });
    const { points, objects } = await applyRetention(fs, ROOT, now);
    expect(points).toBe(1); // as duas automáticas caem na mesma semana: fica a mais recente
    expect(objects).toBe(1); // o project.json original só pertencia ao ponto apagado
    const left = await listPoints(fs, ROOT);
    expect(left.map((p) => p.kind).sort()).toEqual(['auto', 'named']);
    const second = await applyRetention(fs, ROOT, now);
    expect(second).toEqual({ points: 0, objects: 0 });
  });
});

describe('recuperação depois de um travamento', () => {
  it('uma gravação interrompida no meio é refeita ao reabrir', async () => {
    const fs = await demo();
    const { store } = await openStore(fs);
    store.applyEdit([{ op: 'replace', path: '/project/title', value: 'Gravado antes de travar' }], { label: 'Título', autoTest: true });
    await store.flush();
    expect(title(fs)).toBe('Gravado antes de travar');

    // o app morre depois de gravar o diário e antes de terminar o lote
    store.applyEdit([{ op: 'replace', path: '/project/title', value: 'Estado no travamento' }], { label: 'Título', autoTest: true });
    const sceneFile = [...fs.files.keys()].find((k) => k.includes(`scenes/ch01/scene_beach`))!;
    const writes = { 'project.json': fs.files.get(`${ROOT}/project.json`)!.replace('Gravado antes de travar', 'Estado no travamento'), [sceneFile.slice(ROOT.length + 1)]: fs.files.get(sceneFile)! };
    await fs.writeText(`${ROOT}/.vnstudio/journal.json`, JSON.stringify({ writes, deletes: [] }));
    // project.json ficou com o texto antigo no disco (a gravação não chegou nele)

    const reopened = await openStore(fs);
    expect(reopened.recovered).toBe(true);
    expect(reopened.store.getState().doc.project.title).toBe('Estado no travamento');
    expect(title(fs)).toBe('Estado no travamento');
    expect(fs.files.has(`${ROOT}/.vnstudio/journal.json`)).toBe(false);
  });

  it('restaurar um ponto interrompido no meio também é refeito (passa pelo diário)', async () => {
    const fs = await demo();
    const original = title(fs);
    const point = await createPoint(fs, ROOT, { kind: 'named', name: 'Base', now: () => 1 });
    await fs.writeText(`${ROOT}/project.json`, fs.files.get(`${ROOT}/project.json`)!.replace(original, 'Mudado'));
    await restorePoint(fs, ROOT, point.id, () => 2);
    expect(fs.files.has(`${ROOT}/.vnstudio/journal.json`)).toBe(false);
    expect(title(fs)).toBe(original);
    expect(SCENE).toBeTruthy();
  });
});
