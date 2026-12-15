import { describe, expect, it } from 'vitest';
import { flowOrder } from './flow';
import type { SceneNode } from './nodes';

const order = (nodes: SceneNode[], start?: string): string[] => flowOrder(nodes, start).map((r) => `${'.'.repeat(r.depth)}${r.node.id}${r.unreachable ? '!' : ''}`);

describe('ordem do Roteiro pelo fluxo (F3.9)', () => {
  it('cena linear mantém a ordem do array', () => {
    expect(order([{ id: 'a', type: 'line' }, { id: 'b', type: 'line' }, { id: 'c', type: 'end' }])).toEqual(['a', 'b', 'c']);
  });

  it('escolha: cada opção abre um ramo recuado e a junção volta ao nível da escolha', () => {
    const nodes: SceneNode[] = [
      { id: 'q', type: 'choice', options: [{ id: 'o1', text: 'Sim', goto: 'x' }, { id: 'o2', text: 'Não', goto: 'y' }] },
      { id: 'j', type: 'line', next: 'e' },
      { id: 'x', type: 'line', next: 'j' },
      { id: 'y', type: 'line', next: 'j' },
      { id: 'e', type: 'end' },
    ];
    // j vem do array antes de x e y, mas no fluxo só se joga depois dos dois ramos
    const rows = flowOrder(nodes);
    expect(rows.map((r) => `${'.'.repeat(r.depth)}${r.node.id}`)).toEqual(['q', '.x', '.y', 'j', 'e']);
    expect(rows[1]?.via).toBe('Sim');
    expect(rows[2]?.via).toBe('Não');
    expect([...(rows[3]?.cameFrom ?? [])].sort()).toEqual(['x', 'y']);
  });

  it('passos que o início não alcança vão ao final, marcados', () => {
    expect(order([{ id: 'a', type: 'jump', goto: 'c' }, { id: 'b', type: 'line' }, { id: 'c', type: 'end' }])).toEqual(['a', 'c', 'b!']);
  });

  it('respeita o início e não repete passos em laço', () => {
    const nodes: SceneNode[] = [{ id: 'a', type: 'line' }, { id: 'b', type: 'jump', goto: 'a' }, { id: 'c', type: 'line' }];
    expect(order(nodes, 'c')).toEqual(['c', 'a!', 'b!']);
  });

  it('alvo de laço aparece em "vindo de"', () => {
    const rows = flowOrder([{ id: 'a', type: 'line' }, { id: 'b', type: 'jump', goto: 'a' }]);
    expect(rows.map((r) => r.node.id)).toEqual(['a', 'b']);
    expect(rows[0]?.cameFrom).toEqual(['b']);
  });
});
