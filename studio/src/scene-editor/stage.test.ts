import { describe, expect, it } from 'vitest';
import { rectFromDrag, stageAspect, stageAt } from './stage';
import type { SceneNode } from './nodes';

const n = (x: Record<string, unknown>) => x as unknown as SceneNode;

describe('palco no passo (F5.5, #319)', () => {
  const nodes = [
    n({ id: 'bg', type: 'background', asset: 'bg/praia' }),
    n({ id: 'a', type: 'show', character: 'alice', expression: 'feliz', position: 'left' }),
    n({ id: 'b', type: 'show', character: 'bob' }),
    n({ id: 'l1', type: 'line', text: 'Oi' }),
    n({ id: 'h', type: 'hide', character: 'alice' }),
    n({ id: 'bg2', type: 'background', set: 'sala' }),
    n({ id: 'l2', type: 'line', text: 'Tchau' }),
  ];
  const sets = { sala: { layers: [{ id: 'f', asset: 'bg/sala' }, { id: 'm', asset: 'bg/moveis' }] } };

  it('acumula cenário e personagens até o passo', () => {
    const s = stageAt(nodes, 'l1', sets);
    expect(s.background).toEqual(['bg/praia']);
    expect(s.actors).toEqual([
      { character: 'alice', expression: 'feliz', position: 'left' },
      { character: 'bob', position: 'center' },
    ]);
  });
  it('hide tira o personagem e background com set traz as camadas', () => {
    const s = stageAt(nodes, 'l2', sets);
    expect(s.background).toEqual(['bg/sala', 'bg/moveis']);
    expect(s.actors.map((a) => a.character)).toEqual(['bob']);
  });
  it('hide * limpa o palco e um show repetido mantém a expressão anterior', () => {
    const more = [n({ id: 'a', type: 'show', character: 'alice', expression: 'triste' }), n({ id: 'b', type: 'show', character: 'alice', position: 'right' }), n({ id: 'c', type: 'line', text: '' }), n({ id: 'd', type: 'hide', character: '*' }), n({ id: 'e', type: 'line', text: '' })];
    expect(stageAt(more, 'c').actors).toEqual([{ character: 'alice', expression: 'triste', position: 'right' }]);
    expect(stageAt(more, 'e').actors).toEqual([]);
  });
  it('não trava em laços', () => {
    const loop = [n({ id: 'a', type: 'line', text: '', next: 'b' }), n({ id: 'b', type: 'jump', goto: 'a' })];
    expect(stageAt(loop, 'b').actors).toEqual([]);
  });
});

describe('retângulo do arrasto (F5.6, #320)', () => {
  it('ordena os cantos, limita a [0,1] e arredonda', () => {
    expect(rectFromDrag({ x: 0.5, y: 0.6 }, { x: 0.2, y: 0.3 })).toEqual([0.2, 0.3, 0.3, 0.3]);
    expect(rectFromDrag({ x: -0.2, y: 0.5 }, { x: 1.4, y: 0.75 })).toEqual([0, 0.5, 1, 0.25]);
  });
});

describe('proporção do palco (F5.5, #319)', () => {
  it('usa settings.resolution e cai em 16:9 quando falta ou é inválida', () => {
    expect(stageAspect({ settings: { resolution: [1024, 768] } })).toBeCloseTo(4 / 3);
    expect(stageAspect({ settings: { resolution: [1080, 1920] } })).toBeCloseTo(9 / 16);
    expect(stageAspect({})).toBeCloseTo(16 / 9);
    expect(stageAspect({ settings: { resolution: [0, 10] } })).toBeCloseTo(16 / 9);
    expect(stageAspect(undefined)).toBeCloseTo(16 / 9);
  });
});
