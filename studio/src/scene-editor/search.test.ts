import { describe, expect, it } from 'vitest';
import type { LogicalDocument } from '../document';
import { searchSteps } from './search';

const docWith = (...texts: string[]): LogicalDocument =>
  ({ scenes: { s: { id: 's', title: 'S', nodes: texts.map((text, i) => ({ id: `n${i}`, type: 'line', text })) } } }) as unknown as LogicalDocument;

describe('searchSteps', () => {
  it('acha sem ligar para caixa e acento, inclusive acento decomposto no texto original', () => {
    const doc = docWith('Pescar é bom', 'Café quente');
    expect(searchSteps(doc, 'E BOM').map((h) => h.nodeId)).toEqual(['n0']);
    const hit = searchSteps(doc, 'café');
    expect(hit.map((h) => h.nodeId)).toEqual(['n1']);
    expect(hit[0]!.snippet).toBe('Café quente');
  });

  it('em japonês o trecho contém o termo mesmo depois de muitos kana sonoros, e か não acha が', () => {
    const doc = docWith(`${'が'.repeat(30)}猫がいる`, 'がっこう');
    const [hit] = searchSteps(doc, '猫');
    expect(hit!.snippet).toContain('猫');
    expect(searchSteps(doc, 'か')).toEqual([]);
    expect(searchSteps(doc, 'が').length).toBe(2);
    // が escrito decomposto (か + U+3099) também é achado por が
    expect(searchSteps(docWith('がっこう'), 'が').length).toBe(1);
  });
});
