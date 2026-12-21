/// <reference types="node" />
// @vitest-environment node
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument } from '../document';
import { cloneDiskState, commitSave, planSave } from '../document/logical-document';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { decodeCsv, encodeCsv, exportSheet, importTranslation, planSheetImport } from '../translation';
import { bigSceneOf, DEFAULT_SIZE, makeSyntheticDocument } from './synthetic';

/**
 * Metas de desempenho do Studio (F6.1, #327), medidas num projeto sintético de 200 cenas, 10 mil falas e 300 assets:
 *  - ≤ 16 ms por tecla (p95) numa cena de 500 passos. Aqui só se mede o custo do MODELO (`applyEdit`, sem o desenho do
 *    React). A meta COM desenho num navegador real (Chromium) ainda não está medida: pendente (#327 segue aberta);
 *  - validação do projeto inteiro ≤ 500 ms;
 *  - abrir o projeto (listar, ler e montar o documento) ≤ 3 s;
 *  - importar uma planilha de tradução com todas as falas, ou desfazer a importação, ≤ 2 s (#390).
 * A máquina de referência é o PC do Luis (D7), onde esta calibração AINDA NÃO foi medida. A CI é o controle: antes de medir, o teste roda uma carga fixa e
 * escala as metas pela razão entre o tempo dela e o da máquina de referência (`REFERENCE_CALIBRATION_MS`), de modo
 * que uma máquina mais lenta não reprova por ser lenta. `VN_PERF_REPORT=<arquivo>` grava os números em JSON.
 */
const BUDGET = { keystrokeP95Ms: 16, validateMs: 500, openMs: 3000, importMs: 2000 };
// Estimativa provisória, a medir no PC de referência (D7); até lá, a escala é só uma folga para máquinas lentas.
const REFERENCE_CALIBRATION_MS = 40;

function calibrate(): number {
  const sample = JSON.stringify(makeSyntheticDocument({ project: {}, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, scenes: {}, locales: {} } as never, { chapters: 2, scenes: 20, lines: 400, assets: 20, bigScene: 20 }));
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    for (let k = 0; k < 10; k++) JSON.parse(sample);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

const p95 = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] as number;

describe('desempenho no projeto sintético (F6.1)', () => {
  it('digitar, validar e abrir ficam dentro das metas', async () => {
    const scale = Math.max(1, calibrate() / REFERENCE_CALIBRATION_MS);
    const fs = new MemoryFs();
    await createProject(fs, { root: '/syn', title: 'Sintético', defaultLocale: 'pt-BR' });
    const first = await openProject(fs, '/syn');
    if (first.status !== 'opened') throw new Error('não abriu');
    const skeleton = await loadLogicalDocument(fs, first.project);

    // grava o projeto sintético no disco em memória, como o autosave faria
    const doc = makeSyntheticDocument(skeleton.doc);
    const disk = cloneDiskState({ ...skeleton.disk, savedRefs: new Map(), entityFiles: new Map() });
    const plan = planSave(doc, disk);
    expect(Object.keys(doc.scenes)).toHaveLength(DEFAULT_SIZE.scenes);
    const lineCount = Object.values(doc.scenes).reduce((n, s) => n + ((s.nodes as { type: string }[]).filter((x) => x.type === 'line').length), 0);
    expect(lineCount).toBeGreaterThanOrEqual(9_500);
    for (const rel of skeleton.disk.entityFiles.values()) await fs.removeFile(`/syn/${rel}`);
    await commitSave(fs, '/syn', plan, disk);

    // abrir
    const t0 = performance.now();
    const reopened = await openProject(fs, '/syn');
    if (reopened.status !== 'opened') throw new Error('não reabriu');
    const loaded = await loadLogicalDocument(fs, reopened.project);
    const openMs = performance.now() - t0;
    expect(Object.keys(loaded.doc.scenes)).toHaveLength(DEFAULT_SIZE.scenes);

    // validar
    const specs = await loadValidatorSpecs();
    const external = await readExternalFiles(fs, '/syn', loaded.doc);
    validateDocument(specs, { doc: loaded.doc, root: '/syn', external }); // aquece
    const v0 = performance.now();
    const problems = validateDocument(specs, { doc: loaded.doc, root: '/syn', external });
    const validateMs = performance.now() - v0;
    expect(problems.filter((p) => p.severity === 'error')).toEqual([]);

    // digitar: uma tecla = uma edição do texto de uma fala na cena de 500 passos
    const store = createDocumentStore({ fs, root: '/syn', doc: loaded.doc, disk: loaded.disk, saveDelayMs: 1e9 });
    const { sceneId, nodeId } = bigSceneOf(loaded.doc);
    const samples: number[] = [];
    for (let i = 0; i < 300; i++) {
      const t = performance.now();
      store.applyEdit([{ op: 'add', path: `/scenes/${sceneId}/nodes/@${nodeId}/text`, value: `Texto digitado ${'x'.repeat(i % 40)}` }], { label: 'tecla', coalesceKey: `${sceneId}/${nodeId}/text` });
      samples.push(performance.now() - t);
    }
    const keystrokeP95 = p95(samples.slice(20));

    // importar a planilha: todas as linhas novas e, de novo, todas alteradas
    const sheet = decodeCsv(exportSheet(store.getState().doc, 'en', 'csv').data as string);
    const importSheet = (suffix: string): number => {
      const bytes = new TextEncoder().encode(encodeCsv(sheet.map((r, i) => (i === 0 ? r : [r[0]!, r[1]!, r[2]!, `${r[2]} ${suffix}`, 'rascunho', r[5]!]))));
      const t = performance.now();
      const { entries } = planSheetImport(store.getState().doc, 'en', bytes);
      store.run(importTranslation, { lang: 'en', entries });
      const ms = performance.now() - t;
      expect(Object.keys(entries).length).toBeGreaterThanOrEqual(9_500);
      return ms;
    };
    const importNewMs = importSheet('(en)');
    const importChangedMs = importSheet('(en 2)');
    const u0 = performance.now();
    store.undo();
    const importUndoMs = performance.now() - u0;

    const report = { scale: Number(scale.toFixed(2)), openMs: Math.round(openMs), validateMs: Math.round(validateMs), importNewMs: Math.round(importNewMs), importChangedMs: Math.round(importChangedMs), importUndoMs: Math.round(importUndoMs), modelKeystrokeP95Ms: Number(keystrokeP95.toFixed(2)), scenes: DEFAULT_SIZE.scenes, lines: lineCount, assets: DEFAULT_SIZE.assets };
    console.info('[desempenho]', JSON.stringify(report));
    if (process.env.VN_PERF_REPORT) writeFileSync(process.env.VN_PERF_REPORT, JSON.stringify({ ...report, budget: BUDGET }, null, 2));

    expect(keystrokeP95).toBeLessThanOrEqual(BUDGET.keystrokeP95Ms * scale);
    expect(validateMs).toBeLessThanOrEqual(BUDGET.validateMs * scale);
    expect(openMs).toBeLessThanOrEqual(BUDGET.openMs * scale);
    for (const ms of [importNewMs, importChangedMs, importUndoMs]) expect(ms).toBeLessThanOrEqual(BUDGET.importMs * scale);
  }, 120_000);
});
