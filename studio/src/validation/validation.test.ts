/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateProject } from '../../../cli/src/validate/validator';
import { loadLogicalDocument } from '../document';
import { createDocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { createValidationController } from './controller';
import { codes as codePoints, makeFont } from './font-fixtures';
import { requiredCharacters } from './fonts';
import { validateDocument } from './engine';
import { readExternalFiles } from './external';
import { loadValidatorSpecs } from './specs';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const ROOT = '/demo';

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function openDemo() {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, ROOT);
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const result = await openProject(fs, ROOT);
  if (result.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, result.project);
  return { fs, doc, disk };
}

const codes = (xs: { code: string }[]) => xs.map((x) => x.code).sort();

describe('validação do documento em memória', () => {
  it('dá o mesmo resultado que o validador sobre os arquivos da demo', async () => {
    const { fs, doc } = await openDemo();
    const specs = await loadValidatorSpecs();
    const external = await readExternalFiles(fs, ROOT, doc);
    const memory = validateDocument(specs, { doc, root: ROOT, external });
    const disk = validateProject(DEMO);
    expect(codes(memory.filter((p) => p.severity === 'error'))).toEqual(codes(disk.errors));
    expect(codes(memory.filter((p) => p.severity === 'warning'))).toEqual(codes(disk.warnings));
  });

  it('problema de agendamento leva ao agendamento da cena, não ao roteiro', async () => {
    const { fs, doc } = await openDemo();
    const specs = await loadValidatorSpecs();
    const [id, scene] = Object.entries(doc.scenes)[0]!;
    const broken = { ...doc, scenes: { ...doc.scenes, [id]: { ...scene, scheduling: { conditions: [{ variable: 'global.nao_existe', operator: 'equals', value: 1 }] } } } };
    const problems = validateDocument(specs, { doc: broken as typeof doc, root: ROOT, external: await readExternalFiles(fs, ROOT, doc) });
    expect(problems.find((p) => p.code === 'R005')?.target).toEqual({ kind: 'scene', sceneId: id, part: 'scheduling' });
  });

  it('cada problema leva ao ponto exato, com títulos e nomes na mensagem', async () => {
    const { fs, doc } = await openDemo();
    const specs = await loadValidatorSpecs();
    const found = Object.values(doc.scenes).find((sc) => (sc.nodes as { then?: { scene?: string } }[]).some((n) => n.then?.scene));
    if (!found) throw new Error('a demo mudou: preciso de um passo com then.scene');
    const scene = found as { id: string; title: string; nodes: { id: string; then?: { scene?: string } }[] };
    const node = scene.nodes.find((n) => n.then?.scene)!;
    const broken = structuredClone(doc);
    const nodes = (broken.scenes[scene.id] as { nodes: Record<string, unknown>[] }).nodes;
    const at = nodes.findIndex((n) => n.id === node.id);
    nodes[at] = { ...nodes[at]!, then: { scene: '019aaaaa-0000-7000-8000-000000000000' } };
    const problems = validateDocument(specs, { doc: broken, root: ROOT, external: await readExternalFiles(fs, ROOT, broken) });
    const missing = problems.find((p) => p.code === 'R006');
    expect(missing).toBeDefined();
    expect(missing!.target).toEqual({ kind: 'scene', sceneId: scene.id, nodeId: node.id });
    expect(missing!.place).toBe(`o passo ${at + 1} da cena “${scene.title}”`);
    expect(missing!.message).not.toContain('.json');
    expect(missing!.message).not.toContain(node.id);
  });

  it('o controlador revalida sozinho depois de cada edição e recusa plugin que piora o projeto', async () => {
    const { fs, doc, disk } = await openDemo();
    const validation = createValidationController({ fs, root: ROOT, debounceMs: 5 });
    const store = createDocumentStore({ fs, root: ROOT, doc, disk, guard: validation.guard });
    validation.attach(store);
    await validation.validateNow();
    expect(validation.store.getState().status).toBe('ready');
    const before = validation.store.getState().problems.filter((p) => p.severity === 'error').length;

    const sceneId = Object.keys(doc.scenes)[0]!;
    const nodes = (doc.scenes[sceneId] as { nodes: { id: string }[] }).nodes;
    store.applyEdit([{ op: 'replace', path: `/scenes/${sceneId}/nodes/0/type`, value: 'jump' }], { autoTest: true, label: 'quebrar' });
    await new Promise((r) => setTimeout(r, 400));
    const after = validation.store.getState();
    expect(after.revision).toBe(store.getState().revision);
    expect(after.problems.filter((p) => p.severity === 'error').length).toBeGreaterThan(before);

    // plugin: uma edição que cria erro novo é recusada; o Studio edita livremente
    const second = nodes[1]!.id;
    expect(() =>
      store.applyEdit(
        [
          { op: 'test', path: `/scenes/${sceneId}/nodes/@${second}/type`, value: (store.getState().doc.scenes[sceneId] as { nodes: { id: string; type: string }[] }).nodes[1]!.type },
          { op: 'replace', path: `/scenes/${sceneId}/nodes/@${second}/type`, value: 'jump' },
        ],
        { source: 'plugin' },
      ),
    ).toThrowError(/recusou/);
    validation.dispose();
  });

  it('o controlador junta o W020, que lê os arquivos de fonte, e o W005 aproximado à lista', async () => {
    const { fs, doc: loaded, disk } = await openDemo();
    const doc = structuredClone(loaded);
    doc.project.locales = [...(doc.project.locales as string[]), 'ja'];
    const latin = makeFont([...requiredCharacters('pt-BR'), ...requiredCharacters('en')], 12);
    const files = new Map([
      [`${ROOT}/assets/fonts/Nunito-Regular.ttf`, latin],
      [`${ROOT}/assets/fonts/Lobster-Regular.ttf`, latin],
      [`${ROOT}/assets/fonts/NotoSansJP-Regular.ttf`, latin],
    ]);
    const bytes = {
      readBytes: async (p: string) => {
        const f = files.get(p);
        if (!f) throw new Error(`sem ${p}`);
        return f;
      },
      writeBytes: async () => {},
    };
    const manifestIo = { bytes } as unknown as Parameters<typeof createValidationController>[0]['manifestIo'];
    const validation = createValidationController({ fs, root: ROOT, debounceMs: 5, manifestIo });
    const store = createDocumentStore({ fs, root: ROOT, doc, disk });
    validation.attach(store);
    const problems = await validation.validateNow();
    const jaPath = (doc.assets['font/noto_sans_jp'] as { path: string }).path;
    expect(jaPath).toBe('fonts/NotoSansJP-Regular.ttf');
    expect(problems.filter((p) => p.code === 'W020').map((p) => p.message)).toEqual([expect.stringContaining('ja')]);
    // a reserva japonesa passa a cobrir o idioma: o aviso some
    files.set(`${ROOT}/assets/fonts/NotoSansJP-Regular.ttf`, makeFont([...codePoints('abc'), ...requiredCharacters('ja')], 12));
    store.applyEdit([{ op: 'replace', path: '/theme/fonts/dialogue_size', value: 30 }], { autoTest: true, label: 'tamanho' });
    await validation.validateNow();
    expect(validation.store.getState().problems.some((p) => p.code === 'W020')).toBe(false);
    validation.dispose();
  });
});
