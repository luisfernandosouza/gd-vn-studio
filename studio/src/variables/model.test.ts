/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileProject } from '../../../cli/src/bundle/compile';
import { readProjectInput } from '../../preview/project-input';
import { PLUGIN_DIR, PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { createDocumentStore, deepEqual, loadLogicalDocument, type DocumentStore } from '../document';
import { openProject } from '../project-manager/open';
import { checkKey, createVariable, deleteVariable, describeUses, interpolations, listVariables, pluginAccess, renameVariable, rewriteText, suggestKey, updateVariable, usesOf } from './model';

async function demo(): Promise<{ store: DocumentStore; fs: ReturnType<typeof demoMemoryFs> }> {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  return { fs, store: createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 }) };
}

const entry = (store: DocumentStore, rowId: string) => {
  const e = listVariables(store.getState().doc).find((x) => x.rowId === rowId);
  if (!e) throw new Error(rowId);
  return e;
};

describe('texto com {variável}', () => {
  it('acha e troca só referências de verdade, respeitando {{ e }}', () => {
    expect(interpolations('Tenho {global.money} e {{global.money}} e {x}').map((m) => m.ref)).toEqual(['global.money']);
    const map = new Map([['global.money', 'global.coins']]);
    expect(rewriteText('A {global.money}, B {{global.money}}, C {global.money}', map)).toBe('A {global.coins}, B {{global.money}}, C {global.coins}');
  });
});

describe('listar e achar usos (demo)', () => {
  it('lista por escopo e conta os usos', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const all = listVariables(doc);
    expect(all.filter((e) => e.scope === 'global').map((e) => e.key)).toContain('player_money');
    const alice = entry(store, 'character/affection');
    expect(alice.refs).toContain('character.alice.affection');
    const money = entry(store, 'global/player_money');
    const uses = describeUses(doc, usesOf(doc, money));
    expect(uses.some((u) => u.section === 'scenes' && u.nodeId)).toBe(true);
    expect(uses.some((u) => u.section === 'locales')).toBe(true);
    expect(uses.some((u) => u.section === 'variables')).toBe(true); // `is_rich` é derivada de player_money
  });

  it('plugins que acessam a variável', async () => {
    const { store } = await demo();
    const doc = structuredClone(store.getState().doc);
    (doc.plugins['vnstudio.fishing'] as { grants: { variables: { read: string[] } } }).grants.variables.read = ['global.player_money', 'character.*.affection'];
    expect(pluginAccess(doc, entry(store, 'global/player_money'))).toEqual([{ pluginId: 'vnstudio.fishing', mode: 'read' }]);
    const alice = listVariables(doc).find((e) => e.rowId === 'character/affection');
    expect(alice && pluginAccess(doc, alice)).toEqual([{ pluginId: 'vnstudio.fishing', mode: 'read' }]);
  });
});

describe('renomear em todo o projeto', () => {
  it('troca todas as referências, grava renamed_from e desfaz num passo só', async () => {
    const { store } = await demo();
    const before = structuredClone(store.getState().doc);
    const entry0 = entry(store, 'global/player_money');
    const usesBefore = usesOf(before, entry0).length;
    expect(usesBefore).toBeGreaterThan(5);
    const steps = store.getState().undoStack.length;

    store.run(renameVariable, { rowId: 'global/player_money', newKey: 'coins' });

    expect(store.getState().undoStack.length).toBe(steps + 1);
    const doc = store.getState().doc;
    const renamed = entry(store, 'global/coins');
    expect(renamed.def.renamed_from).toEqual(['player_money']);
    expect(JSON.stringify(doc.scenes)).not.toContain('global.player_money');
    expect(JSON.stringify(doc.scenes)).toContain('{global.coins}');
    expect(JSON.stringify(doc.locales)).not.toContain('global.player_money');
    expect(JSON.stringify(doc.variables)).not.toContain('global.player_money'); // derivada is_rich
    expect(usesOf(doc, renamed)).toHaveLength(usesBefore);

    store.undo();
    expect(deepEqual(store.getState().doc, before)).toBe(true);
    store.redo();
    expect(entry(store, 'global/coins').def.renamed_from).toEqual(['player_money']);
  });

  it('encadeia aliases e tira o alias quando volta ao nome antigo', async () => {
    const { store } = await demo();
    store.run(renameVariable, { rowId: 'global/player_money', newKey: 'coins' });
    store.run(renameVariable, { rowId: 'global/coins', newKey: 'gold' });
    expect(entry(store, 'global/gold').def.renamed_from).toEqual(['player_money', 'coins']);
    store.run(renameVariable, { rowId: 'global/gold', newKey: 'player_money' });
    expect(entry(store, 'global/player_money').def.renamed_from).toEqual(['coins', 'gold']);
  });

  it('modelo de personagem: renomeia em todos os personagens e em initial_values', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const alice = Object.values(doc.characters).find((c) => c.key === 'alice');
    expect(alice).toBeTruthy();
    store.applyEdit([{ op: 'add', path: `/characters/${alice?.id as string}/initial_values`, value: { affection: 10 } }], { label: 'preparar' });
    store.run(renameVariable, { rowId: 'character/affection', newKey: 'fondness' });
    const after = store.getState().doc;
    expect(JSON.stringify(after.scenes)).toContain('character.alice.fondness');
    expect(JSON.stringify(after.scenes)).not.toContain('character.alice.affection');
    expect((after.characters[alice?.id as string] as { initial_values: unknown }).initial_values).toEqual({ fondness: 10 });
  });

  it('variável de capítulo vale só no capítulo e nas cenas dele', async () => {
    const { store } = await demo();
    const e = listVariables(store.getState().doc).find((x) => x.scope === 'chapter');
    expect(e?.key).toBe('days_passed');
    store.run(renameVariable, { rowId: e?.rowId as string, newKey: 'days' });
    const json = JSON.stringify(store.getState().doc);
    expect(json).toContain('chapter.days');
    expect(json).not.toContain('chapter.days_passed');
  });

  it('recusa chave inválida, repetida e variável de plugin', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const money = entry(store, 'global/player_money');
    expect(checkKey(doc, money, 'Dinheiro')).toBe('invalid');
    expect(checkKey(doc, money, 'fishing_won')).toBe('taken');
    expect(checkKey(doc, money, 'player_money')).toBe('same');
    expect(() => store.run(renameVariable, { rowId: 'global/player_money', newKey: 'fishing_won' })).toThrow();
    const plugin = listVariables(doc, [{ pluginId: 'p', namespace: 'fishing', pluginName: 'Fishing', variables: [{ key: 'caught', type: 'integer' }] }]).find((e) => e.scope === 'plugin');
    expect(plugin?.readOnly).toBe(true);
  });

  it('o bundle compilado leva o alias para o Save Manager (Data Model §12)', async () => {
    const { store, fs } = await demo();
    store.run(renameVariable, { rowId: 'global/player_money', newKey: 'coins' });
    await store.flush();
    const compiled = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    const aliases = (compiled.bundle as unknown as { aliases?: Record<string, string> }).aliases;
    expect(aliases?.['global.player_money']).toBe('global.coins');
    await store.dispose();
  });
});

describe('criar, editar e apagar', () => {
  it('gera a chave do nome e cria em qualquer escopo', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    expect(suggestKey(doc, 'global', undefined, 'Dinheiro Extra')).toBe('dinheiro_extra');
    expect(suggestKey(doc, 'global', undefined, 'Dinheiro')).toBe('dinheiro');
    expect(suggestKey(doc, 'global', undefined, 'É rico')).toBe('e_rico');
    expect(suggestKey(doc, 'global', undefined, 'is rich')).toBe('is_rich_2');
    store.run(createVariable, { scope: 'global', def: { key: 'karma', name: 'Karma', type: 'integer', default: 0 } });
    const scene = Object.values(store.getState().doc.scenes)[0];
    store.run(createVariable, { scope: 'scene', ownerId: scene?.id as string, def: { key: 'tries', type: 'integer', default: 0 } });
    const chapter = Object.values(store.getState().doc.chapters)[1];
    store.run(createVariable, { scope: 'chapter', ownerId: chapter?.id as string, def: { key: 'mood', type: 'string', default: '' } });
    const keys = listVariables(store.getState().doc).map((e) => e.rowId);
    expect(keys).toContain('global/karma');
    expect(keys.some((k) => k.endsWith('/tries'))).toBe(true);
    expect(keys.some((k) => k.endsWith('/mood'))).toBe(true);
    expect(() => store.run(createVariable, { scope: 'global', def: { key: 'karma', type: 'integer' } })).toThrow();
  });

  it('edita campos e apaga (inclusive initial_values)', async () => {
    const { store } = await demo();
    store.run(updateVariable, { rowId: 'global/player_money', set: { name: 'Moedas', description: undefined } });
    expect(entry(store, 'global/player_money').def.name).toBe('Moedas');
    expect(() => store.run(updateVariable, { rowId: 'global/player_money', set: { key: 'x' } })).toThrow();
    store.run(deleteVariable, { rowId: 'global/endings_seen' });
    expect(listVariables(store.getState().doc).some((e) => e.key === 'endings_seen')).toBe(false);
  });
});
