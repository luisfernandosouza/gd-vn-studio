import { describe, expect, it } from 'vitest';
import { handlePath, layoutNodes, nodeHandles, sceneEdges } from './graph';
import type { SceneNode } from './nodes';

const nodes: SceneNode[] = [
  { id: 'a', type: 'line', text: 'oi' },
  { id: 'b', type: 'choice', options: [{ id: 'o1', text: 'x', goto: 'd' }, { id: 'o2', text: 'y' }] },
  { id: 'c', type: 'branch', cases: [{ id: 'k1', conditions: [], goto: 'a' }], else: 'd' },
  { id: 'd', type: 'jump', goto: 'a' },
  { id: 'e', type: 'end' },
];

describe('arestas da cena', () => {
  it('liga o fluxo sequencial, as opções, os casos, o else e o jump', () => {
    const edges = sceneEdges(nodes).map((e) => `${e.source}:${e.handle}>${e.target}${e.implicit ? '*' : ''}`);
    expect(edges).toEqual(['a:next>b*', 'b:next>c*', 'b:option:o1>d', 'c:next>d*', 'c:case:k1>a', 'c:else>d', 'd:goto>a']);
  });

  it('escolha com destino em toda opção e uma sempre visível não segue para o passo de baixo (#402)', () => {
    const next = (options: object[], extra: object = {}) =>
      sceneEdges([{ id: 'a', type: 'choice', options, ...extra } as SceneNode, { id: 'b', type: 'line' }, { id: 'c', type: 'end' }]).filter((e) => e.source === 'a' && e.handle === 'next');
    const cond = [{ var: 'global.x' }];
    expect(next([{ id: 'o1', goto: 'c' }, { id: 'o2', goto: 'c', visible_if: cond }])).toEqual([]);
    expect(next([{ id: 'o1', goto: 'c' }, { id: 'o2' }])).toHaveLength(1);
    expect(next([{ id: 'o1', goto: 'c', visible_if: cond }])).toHaveLength(1);
    expect(next([{ id: 'o1', goto: 'c' }], { next: 'b' })).toHaveLength(1);
  });

  it('usa o next explícito no lugar do nó seguinte do array e não liga jump/end ao seguinte', () => {
    const edges = sceneEdges([{ id: 'a', type: 'line', next: 'c' }, { id: 'b', type: 'jump', goto: 'a' }, { id: 'c', type: 'end' }]);
    expect(edges.find((e) => e.source === 'a')).toMatchObject({ target: 'c', implicit: false });
    expect(edges.some((e) => e.source === 'b' && e.handle === 'next')).toBe(false);
  });

  it('cobre interact (hotspots e exit) e plugin (outcomes e on_error)', () => {
    const edges = sceneEdges([
      { id: 'i', type: 'interact', hotspots: [{ id: 'h', area: {}, goto: 'p' }], exit: { goto: 'e' } },
      { id: 'p', type: 'plugin', activity: 'x.y', on_result: { outcomes: { won: 'e' } }, on_error: 'i' },
      { id: 'e', type: 'end' },
    ]).map((e) => `${e.source}:${e.handle}>${e.target}`);
    expect(edges).toEqual(expect.arrayContaining(['i:hotspot:h>p', 'i:exit>e', 'p:outcome:won>e', 'p:on_error>i']));
  });

  it('ignora destinos que não existem', () => {
    expect(sceneEdges([{ id: 'a', type: 'jump', goto: 'nada' }])).toEqual([]);
  });
});

describe('alças e caminhos', () => {
  it('cada alça aponta para o campo certo do JSON', () => {
    expect(handlePath(nodes[1]!, 'option:o1')).toBe('/options/@o1/goto');
    expect(handlePath(nodes[2]!, 'case:k1')).toBe('/cases/@k1/goto');
    expect(handlePath(nodes[2]!, 'else')).toBe('/else');
    expect(handlePath(nodes[3]!, 'next')).toBeNull();
    expect(handlePath(nodes[0]!, 'next')).toBe('/next');
    expect(handlePath(nodes[0]!, 'exit')).toBe('/exit/goto');
  });

  it('lista as saídas de cada tipo', () => {
    expect(nodeHandles(nodes[1]!).map((h) => h.handle)).toEqual(['next', 'option:o1', 'option:o2']);
    expect(nodeHandles(nodes[3]!).map((h) => h.handle)).toEqual(['goto']);
    expect(nodeHandles(nodes[4]!)).toEqual([]);
  });
});

describe('posição no grafo', () => {
  it('usa editor.x/y e, sem isso, uma grade por profundidade', () => {
    const pos = layoutNodes([{ id: 'a', type: 'line', editor: { x: 5, y: 6 } }, { id: 'b', type: 'line' }, { id: 'o', type: 'jump', goto: 'o' }], 'a');
    expect(pos.get('a')).toEqual({ x: 5, y: 6 });
    expect(pos.get('b')).toEqual({ x: 300, y: 0 });
    expect(pos.get('o')?.x).toBe(600);
  });
});
