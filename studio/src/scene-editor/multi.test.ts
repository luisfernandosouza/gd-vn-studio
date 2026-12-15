import { describe, expect, it } from 'vitest';
import { cloneForPaste } from './multi';
import type { SceneNode } from './nodes';

describe('cloneForPaste: ligações para fora da cópia', () => {
  const node = { id: 'p', type: 'plugin', activity: 'x.y', next: 'gone', on_error: 'here', on_result: { outcomes: { won: 'gone', lost: 'p2' } }, options: [{ id: 'o', goto: 'gone' }] } as unknown as SceneNode;
  it('descarta o que não existe na cópia nem na cena de destino e conta', () => {
    let dropped = 0;
    const out = cloneForPaste(node, new Map([['p', 'P'], ['p2', 'P2']]), (o) => `new_${o}`, (id) => id === 'here', () => dropped++) as unknown as Record<string, unknown>;
    expect(out.next).toBeUndefined();
    expect(out.on_error).toBe('here');
    expect((out.on_result as { outcomes: unknown }).outcomes).toEqual({ lost: 'P2' });
    expect((out.options as { goto?: string }[])[0]!.goto).toBeUndefined();
    expect(dropped).toBe(3);
  });
  it('na mesma cena (tudo existe) mantém', () => {
    let dropped = 0;
    const out = cloneForPaste(node, new Map([['p', 'P']]), (o) => o, () => true, () => dropped++) as unknown as Record<string, unknown>;
    expect(out.next).toBe('gone');
    expect((out.on_result as { outcomes: unknown }).outcomes).toEqual({ won: 'gone', lost: 'p2' });
    expect(dropped).toBe(0);
  });
});
