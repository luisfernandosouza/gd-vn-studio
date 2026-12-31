import { describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { runCommand } from './commands';
import { sceneEdges } from './graph';
import type { SceneNode } from './nodes';
import { setTargetNode, setTargetScene } from './scene-target';

function make(nodes: unknown[]): DocumentStore {
  const doc = {
    project: {}, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {}, chapters: { c: { id: 'c' } },
    scenes: { a: { id: 'a', chapter: 'c', nodes }, b: { id: 'b', chapter: 'c', nodes: [{ id: 'x', type: 'end' }] }, d: { id: 'd', chapter: 'c', nodes: [{ id: 'x', type: 'end' }] } },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const nodes = (s: DocumentStore) => s.getState().doc.scenes.a!.nodes as unknown as SceneNode[];
const choice = { id: 'q', type: 'choice', options: [{ id: 'o1', text: '1' }, { id: 'o2', text: '2' }] };
const at = (option: string) => ({ sceneId: 'a', nodeId: 'q', path: `/options/@${option}/goto` });
const link = (s: DocumentStore, option: string, target: string, n = option) => runCommand(s, setTargetScene, { ...at(option), target, endId: `e${n}`, guardId: `g${n}` });

describe('ligar opção a cena', () => {
  it('o último passo que terminava a cena continua terminando: não cai na cena da opção', () => {
    const s = make([choice, { id: 'l', type: 'line', text: 'fim' }]);
    link(s, 'o1', 'b');
    expect(nodes(s).map((n) => [n.id, n.then])).toEqual([['q', undefined], ['l', undefined], ['go1', 'schedule'], ['eo1', { scene: 'b' }]]);
    expect(sceneEdges(nodes(s)).filter((e) => e.target === 'eo1').map((e) => e.source)).toEqual(['q']);
  });

  it('duas opções para a mesma cena dividem o passo; mudar uma não muda a outra', () => {
    const s = make([choice, { id: 'z', type: 'end' }]);
    link(s, 'o1', 'b');
    link(s, 'o2', 'b');
    expect(nodes(s)).toHaveLength(3);
    link(s, 'o2', 'd', 'n');
    expect(nodes(s).map((n) => n.then)).toEqual([undefined, undefined, { scene: 'b' }, { scene: 'd' }]);
    link(s, 'o2', 'b');
    // o passo que só servia à ligação antiga sai junto
    expect(nodes(s)).toHaveLength(3);
  });

  it('trocar a cena de uma ligação própria reaproveita o passo', () => {
    const s = make([choice, { id: 'z', type: 'end' }]);
    link(s, 'o1', 'b');
    link(s, 'o1', 'd', 'n');
    expect(nodes(s).map((n) => [n.id, n.then])).toEqual([['q', undefined], ['z', undefined], ['eo1', { scene: 'd' }]]);
  });

  it('"Fim da cena" com final ou anotação do autor não é apagado', () => {
    const s = make([{ ...choice, options: [{ id: 'o1', text: '1', goto: 'k' }] }, { id: 'z', type: 'end' }, { id: 'k', type: 'end', then: { scene: 'b' }, note: 'meu' }]);
    runCommand(s, setTargetNode, { ...at('o1'), value: 'z' });
    expect(nodes(s).map((n) => n.id)).toEqual(['q', 'z', 'k']);
  });
});
