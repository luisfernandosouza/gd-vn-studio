/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { addNode, runCommand } from './commands';
import { SceneEditor } from './SceneEditor';

// Defeito #286: a escolha montada pelo inspetor (opção com Texto e Valor, "Gravar resposta em" e um efeito set)
// dava `S000 nodes/N: não corresponde a nenhuma das formas aceitas`. Este teste usa o inspetor renderizado e o
// validador de verdade, e falha na versão sem a correção.

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const ROOT = '/demo';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
afterEach(cleanup);

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function openDemoStore(): Promise<{ store: DocumentStore; fs: MemoryFs }> {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, ROOT);
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const opened = await openProject(fs, ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  return { store: createDocumentStore({ fs, root: ROOT, doc, disk, saveDelayMs: 1e9 }), fs };
}

async function errorCodes(store: DocumentStore, fs: MemoryFs): Promise<string[]> {
  const doc = store.getState().doc;
  const problems = validateDocument(await loadValidatorSpecs(), { doc, root: ROOT, external: await readExternalFiles(fs, ROOT, doc) });
  return problems.filter((p) => p.severity === 'error').map((p) => p.code);
}

describe('escolha montada pelo inspetor (#286)', () => {
  it('Valor, Gravar resposta em e efeito digitados no inspetor nunca produzem S000', async () => {
    const { store, fs } = await openDemoStore();
    const scene = Object.values(store.getState().doc.scenes)[0] as { id: string; nodes: { id: string }[] };
    runCommand(store, addNode, { sceneId: scene.id, type: 'choice', id: '019b0000-0000-7000-8000-00000000c001', afterId: scene.nodes[0]!.id });
    const choiceId = '019b0000-0000-7000-8000-00000000c001';
    const baseline = await errorCodes(store, fs);
    render(<SceneEditor store={store} initialSceneId={scene.id} initialNodeId={choiceId} />);
    const side = document.querySelector('.se-side') as HTMLElement;

    fireEvent.click(within(side).getByRole('button', { name: 'Add option' }));
    const option = () => (store.getState().doc.scenes[scene.id]!.nodes as { id: string; options: Record<string, unknown>[] }[]).find((n) => n.id === choiceId)!;
    fireEvent.change(within(side).getByLabelText('Text', { selector: 'input' }), { target: { value: 'Pescar' } });
    // o que o autor costuma digitar: maiúscula e espaço no Valor, resposta sem o prefixo do escopo
    fireEvent.change(within(side).getByLabelText('Value'), { target: { value: 'Sim' } });
    fireEvent.change(within(side).getByLabelText('Record answer in'), { target: { value: 'escolha' } });
    fireEvent.click(within(side).getByRole('button', { name: 'Add effect' }));

    const codes = await errorCodes(store, fs);
    expect(codes.filter((c) => c === 'S000'), 'S000 no documento montado pelo inspetor').toEqual([]);
    expect(codes.filter((c) => !baseline.includes(c))).toEqual([]);
    // o texto que o schema recusa fica no campo, sem ir para o documento
    const node = option();
    expect(node.options[0]).toMatchObject({ text: 'Pescar' });
    expect(node.options[0]).not.toHaveProperty('value');
    expect(node).not.toHaveProperty('record');
  });

  it('sem variável gravável o botão de efeito espera, em vez de gravar variable vazio', () => {
    const doc = {
      project: {}, variables: {}, assets: {}, sets: {}, theme: {}, plugins: {}, ui: {}, locales: {}, characters: {}, chapters: {},
      scenes: { s: { id: 's', title: 'S', nodes: [{ id: 'n', type: 'choice', options: [{ id: 'o', text: 'A' }] }] } },
    } as unknown as LogicalDocument;
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
    render(<SceneEditor store={store} initialSceneId="s" initialNodeId="n" />);
    expect(screen.getByRole('button', { name: 'Add effect' })).toBeDisabled();
  });
});
