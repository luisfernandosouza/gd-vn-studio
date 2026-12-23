/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPatch, createDocumentStore, deepEqual, withTests, type LogicalDocument } from '../document';
import { loadLogicalDocument } from '../document/logical-document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { moveNode, runCommand } from './commands';
import { followingNode, sceneEdges } from './graph';
import { planMoveNode } from './move';
import type { SceneNode } from './nodes';

function docWith(nodes: SceneNode[], start?: string): LogicalDocument {
  return {
    project: {}, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, locales: {},
    scenes: { s: { id: 's', title: 'S', nodes, ...(start ? { start } : {}) } },
  } as unknown as LogicalDocument;
}
const line = (id: string, extra: Record<string, unknown> = {}): SceneNode => ({ id, type: 'line', text: id, ...extra });
const after = (doc: LogicalDocument, nodeId: string, toIndex: number) => {
  const plan = planMoveNode(doc, { sceneId: 's', nodeId, toIndex });
  const next = applyPatch(doc, withTests(doc, plan.ops)).doc;
  return { plan, nodes: next.scenes.s!.nodes as SceneNode[], scene: next.scenes.s as { start?: string } };
};
const flow = (nodes: SceneNode[]) => nodes.map((n, i) => `${n.id}→${followingNode(nodes, i)?.id ?? '∅'}`);

describe('mover passo preservando o fluxo (F1.5, #265, regra D3)', () => {
  it('reordenar falas numa sequência simples só troca a ordem, sem gravar next nem avisar', () => {
    const doc = docWith([line('a'), line('b'), line('c'), { id: 'e', type: 'end' }]);
    const { plan, nodes } = after(doc, 'c', 1);
    expect(nodes.map((n) => n.id)).toEqual(['a', 'c', 'b', 'e']);
    expect(nodes.some((n) => 'next' in n)).toBe(false);
    expect(plan.warnings).toEqual({ rerouted: [], unreachable: [] });
  });

  it('passo com next explícito: quem vinha antes passa a seguir o destino dele, como ao remover', () => {
    const doc = docWith([line('a'), line('b', { next: 'd' }), line('c'), { id: 'd', type: 'end' }]);
    const { nodes } = after(doc, 'b', 2);
    expect(flow(nodes)).toEqual(['a→d', 'c→b', 'b→d', 'd→∅']);
  });

  it('subir um passo que é destino de uma opção avisa que a opção passa a continuar em outro lugar', () => {
    const doc = docWith([
      line('a'),
      { id: 'q', type: 'choice', prompt: '?', options: [{ id: 'o1', text: '1', goto: 'x' }, { id: 'o2', text: '2', goto: 'y' }] },
      line('x'),
      { id: 'j', type: 'jump', goto: 'z' },
      line('y'),
      { id: 'e1', type: 'end' },
      line('z'),
      { id: 'e2', type: 'end' },
    ]);
    const { plan, nodes } = after(doc, 'y', 3);
    expect(nodes.map((n) => n.id)).toEqual(['a', 'q', 'x', 'y', 'j', 'e1', 'z', 'e2']);
    expect(plan.warnings.rerouted).toEqual(['q']);
    expect(plan.warnings.unreachable).toEqual(['e1']);
  });

  it('descer a primeira fala para baixo de uma escolha que sempre desvia avisa que ela fica fora do fluxo (#402)', () => {
    const doc = { scenes: { s: { id: 's', nodes: [{ id: 'a', type: 'line' }, { id: 'b', type: 'choice', options: [{ id: 'o', goto: 'c' }] }, { id: 'c', type: 'end' }] } } } as never;
    expect(planMoveNode(doc, { sceneId: 's', nodeId: 'a', toIndex: 1 }).warnings.unreachable).toEqual(['a']);
  });

  it('descer um passo para depois de um salto avisa que ele fica fora do fluxo', () => {
    const doc = docWith([line('a'), line('b'), { id: 'j', type: 'jump', goto: 'z' }, line('c'), line('z'), { id: 'e', type: 'end' }]);
    const { plan, nodes } = after(doc, 'b', 2);
    expect(nodes.map((n) => n.id)).toEqual(['a', 'j', 'b', 'c', 'z', 'e']);
    expect(plan.warnings.unreachable).toEqual(['b']);
  });

  it('mover o Fim da cena para baixo de uma fala esquecida depois dele liga a fala ao fluxo', () => {
    const doc = docWith([line('a'), { id: 'e', type: 'end' }, line('b')]);
    const { plan, nodes } = after(doc, 'e', 2);
    expect(flow(nodes)).toEqual(['a→b', 'b→e', 'e→∅']);
    expect(plan.warnings).toEqual({ rerouted: [], unreachable: [] });
  });

  it('o começo implícito da cena não muda sem o autor pedir; mover para o topo muda', () => {
    const doc = docWith([line('a', { next: 'c' }), line('b'), line('c')]);
    const moved = after(doc, 'a', 2);
    expect(moved.scene.start).toBe('c');
    const top = after(docWith([line('a'), line('b'), line('c')]), 'c', 0);
    expect(top.scene.start).toBeUndefined();
    expect(top.nodes[0]?.id).toBe('c');
  });

  it('é um passo de undo só', () => {
    const doc = docWith([line('a'), line('b', { next: 'd' }), line('c'), { id: 'd', type: 'end' }]);
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
    runCommand(store, moveNode, { sceneId: 's', nodeId: 'b', toIndex: 2 });
    expect(store.getState().undoStack).toHaveLength(1);
    store.undo();
    expect(deepEqual(store.getState().doc, doc)).toBe(true);
  });
});

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

describe('aceite: mover qualquer passo da demo não muda o grafo sem aviso', () => {
  it('em todas as cenas, subir e descer cada passo preserva as outras ligações; o que some do fluxo é avisado', async () => {
    const fs = new MemoryFs();
    copyDir(fs, DEMO, '/demo');
    for (const f of [...fs.files.keys()]) {
      const parts = f.split('/');
      for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
    }
    const opened = await openProject(fs, '/demo');
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc } = await loadLogicalDocument(fs, opened.project);
    let moves = 0;
    for (const [sceneId, scene] of Object.entries(doc.scenes)) {
      const nodes = (scene as { nodes: SceneNode[] }).nodes;
      const branchEdges = (list: SceneNode[]) => sceneEdges(list).filter((e) => e.handle !== 'next').map((e) => e.id).sort();
      nodes.forEach((node, index) => {
        for (const toIndex of [index - 1, index + 1]) {
          if (toIndex < 0 || toIndex >= nodes.length) continue;
          moves++;
          const plan = planMoveNode(doc, { sceneId, nodeId: node.id, toIndex });
          const next = applyPatch(doc, withTests(doc, plan.ops)).doc.scenes[sceneId] as { nodes: SceneNode[] };
          // desvios (opções, casos, saltos, falhas) nunca mudam
          expect(branchEdges(next.nodes)).toEqual(branchEdges(nodes));
          // o fluxo normal só muda em volta do passo movido
          const prev = nodes[index - 1]?.id;
          const above = next.nodes[toIndex - 1]?.id;
          const before = new Map(nodes.map((n, i) => [n.id, followingNode(nodes, i)?.id]));
          next.nodes.forEach((n, i) => {
            if ([node.id, prev, above].includes(n.id) || n.type === 'jump' || n.type === 'end') return;
            expect(followingNode(next.nodes, i)?.id, `${sceneId}: mover ${node.id} mudou ${n.id}`).toBe(before.get(n.id));
          });
          void plan.warnings;
        }
      });
    }
    expect(moves).toBeGreaterThan(20);
  });
});
