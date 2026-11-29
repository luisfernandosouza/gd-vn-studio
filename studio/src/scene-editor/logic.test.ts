/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { loadLogicalDocument } from '../document';
import { openProject } from '../project-manager/open';
import {
  buildCatalog, comparisonFor, condKind, convertGroup, entitySysVars, exprKind, fnArgs, fromItems, opsForType, operatorsFor, reshapeEffect, resolveVar, toItems, withChildren, type VarInfo,
} from './logic';
import type { Json } from './nodes';

const num: VarInfo = { id: 'global.money', label: 'Money', group: 'global', type: 'integer', min: 0, max: 100, writable: true };
const flag: VarInfo = { id: 'global.won', label: 'Won', group: 'global', type: 'boolean', writable: true };

describe('modelo do Condition Editor', () => {
  it('lista é "todas"; objeto único continua objeto enquanto sobrar um', () => {
    expect(toItems(undefined)).toEqual([]);
    expect(toItems({ not: { all: [] } })).toHaveLength(1);
    const one = { all: [] };
    expect(fromItems(one, [one])).toBe(one);
    expect(fromItems(one, [one, one])).toEqual([one, one]);
    expect(fromItems([one], [one])).toEqual([one]);
  });

  it('troca o tipo do grupo sem perder as condições', () => {
    const a = comparisonFor(num, 'equals');
    const b = comparisonFor(flag, 'equals');
    expect(convertGroup({ all: [a, b] }, 'any')).toEqual({ any: [a, b] });
    expect(convertGroup({ all: [a, b] }, 'not')).toEqual({ not: { all: [a, b] } });
    expect(convertGroup({ all: [a] }, 'not')).toEqual({ not: a });
    expect(convertGroup({ not: { any: [a, b] } }, 'all')).toEqual({ all: [a, b] });
    expect(convertGroup({ not: a }, 'any')).toEqual({ any: [a] });
    expect(withChildren({ not: a }, [b])).toEqual({ not: b });
    expect(condKind({ event_since_last_selection: 'x' })).toBe('event');
  });

  it('is_default não tem value; in/not_in pedem lista; valor respeita o limite', () => {
    expect(comparisonFor(num, 'is_default')).toEqual({ variable: 'global.money', operator: 'is_default' });
    expect(comparisonFor(num, 'in')).toEqual({ variable: 'global.money', operator: 'in', value: [0] });
    expect(operatorsFor('boolean')).toEqual(['equals', 'is_default']);
    expect(operatorsFor('string')).toContain('contains');
    expect(operatorsFor('integer')).not.toContain('contains');
  });

  it('efeitos: operação e valor acompanham o tipo da variável', () => {
    expect(opsForType('boolean')).toEqual(['set', 'toggle', 'reset']);
    expect(opsForType('integer')).not.toContain('toggle');
    expect(reshapeEffect({ op: 'add', variable: 'global.money', value: 5 }, { op: 'reset' })).toEqual({ op: 'reset', variable: 'global.money' });
    expect(reshapeEffect({ op: 'add', variable: 'global.money', value: 5 }, { variable: flag })).toEqual({ op: 'set', variable: 'global.won', value: false });
    expect(reshapeEffect({ op: 'set', variable: 'global.money', value: 5 }, { variable: { ...num, id: 'global.other' } })).toEqual({ op: 'set', variable: 'global.other', value: 5 });
    expect(fnArgs('clamp', [1])).toEqual([1, 0, 0]);
    expect(fnArgs('add', [1, 2, 3])).toEqual([1, 2]);
  });

  it('variável desconhecida (ex.: de plugin) vira entrada crua, sem perder a referência', () => {
    expect(resolveVar([num], 'plugin.fishing.score', 'integer')).toMatchObject({ id: 'plugin.fishing.score', group: 'other', type: 'integer', writable: true });
    expect(resolveVar([num], 'sys.ui.x').writable).toBe(false);
  });
});

describe('aceite do M6-06: condições e efeitos da demo viram frases', () => {
  it('toda variável, operador e expressão da demo é reconhecida pelo editor', async () => {
    const fs = demoMemoryFs();
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc } = await loadLogicalDocument(fs, opened.project);
    const sys = entitySysVars(doc, { scenePlays: String, chapterDone: String, ending: String });
    let comparisons = 0;
    let effects = 0;
    const checkExpr = (e: unknown, vars: VarInfo[]): void => {
      const k = exprKind(e);
      const o = e as Json;
      if (k === 'var') expect(vars.find((v) => v.id === o.var), String(o.var)).toBeDefined();
      if (k === 'fn') (o.args as unknown[]).forEach((a) => checkExpr(a, vars));
    };
    const checkCond = (c: unknown, vars: VarInfo[]): void => {
      for (const item of toItems(c)) {
        const kind = condKind(item);
        if (kind === 'all' || kind === 'any') (item[kind] as Json[]).forEach((x) => checkCond(x, vars));
        else if (kind === 'not') checkCond(item.not, vars);
        else if (kind === 'comparison') {
          comparisons++;
          const v = vars.find((x) => x.id === item.variable);
          expect(v, String(item.variable)).toBeDefined();
          expect(operatorsFor(v!.type), String(item.variable)).toContain(item.operator);
        }
      }
    };
    const checkEffects = (list: unknown, vars: VarInfo[]): void => {
      for (const e of list as Json[]) {
        effects++;
        const v = vars.find((x) => x.id === e.variable);
        expect(v?.writable, String(e.variable)).toBe(true);
        expect(opsForType(v!.type), String(e.variable)).toContain(e.op);
        if (e.value !== undefined) checkExpr(e.value, [...vars, ...sys]);
      }
    };
    for (const scene of Object.values(doc.scenes)) {
      const vars = [...buildCatalog(doc, scene.id as string), ...sys];
      for (const node of (scene.nodes ?? []) as Json[]) {
        for (const item of [node, ...((node.options ?? node.hotspots ?? node.cases ?? []) as Json[])]) {
          for (const key of ['visible_if', 'enabled_if', 'conditions'] as const) if (item[key] !== undefined) checkCond(item[key], vars);
          if (item.effects) checkEffects(item.effects, vars);
        }
        const onResult = node.on_result as { effects?: unknown } | undefined;
        if (onResult?.effects) checkEffects(onResult.effects, vars);
      }
    }
    expect(comparisons).toBeGreaterThan(0);
    expect(effects).toBeGreaterThan(8);
  });
});
