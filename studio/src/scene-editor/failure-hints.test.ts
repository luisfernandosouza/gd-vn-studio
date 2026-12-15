import { describe, expect, it } from 'vitest';
import { effectMayFail, guardsFor } from './failure-hints';
import type { VarInfo } from './logic';

const base = { label: 'x', group: 'global', writable: true, reject: true } as const;
const gold: VarInfo = { ...base, id: 'global.gold', type: 'integer', min: 0, max: 100 };
const onlyMin: VarInfo = { ...base, id: 'global.debt', type: 'integer', min: 0 };
const name: VarInfo = { ...base, id: 'global.name', type: 'string', maxLength: 5 };
const clamp: VarInfo = { ...gold, id: 'global.soft', reject: false };
const vars = [gold, onlyMin, name, clamp];
const eff = (op: string, variable: string, value?: unknown) => ({ op, variable, ...(value !== undefined && { value }) });

describe('efeitos que podem falhar (F3.14, #306)', () => {
  it('subtract positivo arrisca o mínimo; subtract negativo arrisca o máximo', () => {
    expect(guardsFor(eff('subtract', 'global.gold', 10), vars)).toEqual([{ variable: 'global.gold', operator: 'greater_than_or_equal', value: 10 }]);
    expect(guardsFor(eff('subtract', 'global.gold', -10), vars)).toEqual([{ variable: 'global.gold', operator: 'less_than_or_equal', value: 90 }]);
    expect(effectMayFail(eff('subtract', 'global.debt', -10), vars)).toBe(false);
  });
  it('add negativo arrisca o mínimo e ganha guarda', () => {
    expect(effectMayFail(eff('add', 'global.gold', -5), vars)).toBe(true);
    expect(guardsFor(eff('add', 'global.gold', -5), vars)).toEqual([{ variable: 'global.gold', operator: 'greater_than_or_equal', value: 5 }]);
    expect(effectMayFail(eff('add', 'global.debt', 5), vars)).toBe(false);
  });
  it('add positivo arrisca o máximo', () => {
    expect(guardsFor(eff('add', 'global.gold', 30), vars)).toEqual([{ variable: 'global.gold', operator: 'less_than_or_equal', value: 70 }]);
  });
  it('multiply com min/max e reject pode falhar; por 1 não', () => {
    expect(effectMayFail(eff('multiply', 'global.gold', 2), vars)).toBe(true);
    expect(effectMayFail(eff('multiply', 'global.gold', 1), vars)).toBe(false);
    expect(guardsFor(eff('multiply', 'global.gold', 2), vars)).toEqual([
      { variable: 'global.gold', operator: 'less_than_or_equal', value: 50 },
      { variable: 'global.gold', operator: 'greater_than_or_equal', value: 0 },
    ]);
    expect(guardsFor(eff('multiply', 'global.gold', -2), vars)).toEqual([]);
  });
  it('set fora dos limites falha sem guarda; set dentro não falha', () => {
    expect(effectMayFail(eff('set', 'global.gold', 500), vars)).toBe(true);
    expect(guardsFor(eff('set', 'global.gold', 500), vars)).toEqual([]);
    expect(effectMayFail(eff('set', 'global.gold', 50), vars)).toBe(false);
  });
  it('max_length com reject em string', () => {
    expect(effectMayFail(eff('set', 'global.name', 'abcdefgh'), vars)).toBe(true);
    expect(effectMayFail(eff('set', 'global.name', 'abc'), vars)).toBe(false);
    expect(effectMayFail(eff('set', 'global.name', undefined), vars)).toBe(true);
  });
  it('sem reject (clamp) nada falha', () => {
    expect(effectMayFail(eff('subtract', 'global.soft', 10), vars)).toBe(false);
  });
});
