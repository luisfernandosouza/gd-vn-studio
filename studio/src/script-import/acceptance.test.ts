/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { createDocumentStore, loadLogicalDocument } from '../document';
import { openProject } from '../project-manager/open';
import { runCommand } from '../scene-editor/commands';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { parseScript } from './parse';
import { importScript } from './plan';

/** O exemplo do Req §10, palavra por palavra. */
const EXAMPLE = `# Encontro na praia
[cenário: praia de dia]
[música: ondas]
[mostrar: Alice feliz centro]
Alice: Oi! Você é novo por aqui?
O vento sopra do mar.
? Vamos pescar!
? Só quero conversar.
`;

/**
 * Aceite do M7-09: o exemplo do Req §10 vira uma cena; itens não encontrados viram `unresolved` (W013).
 * A demo não tem "praia de dia", "ondas" (a música dela é `music/waves`) nem a expressão "feliz" (é `happy`).
 */
describe('aceite do M7-09: importar o exemplo do Req §10 na demo', () => {
  it('vira uma cena válida, com os itens não encontrados em W013 (erro na exportação)', async () => {
    const fs = demoMemoryFs();
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc, disk } = await loadLogicalDocument(fs, opened.project);
    const store = createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });
    const specs = await loadValidatorSpecs();
    const external = await readExternalFiles(fs, PROJECT_ROOT, doc);
    const before = validateDocument(specs, { doc, root: PROJECT_ROOT, external });
    const chapter = Object.keys(doc.chapters)[0]!;

    runCommand(store, importScript, { script: parseScript(EXAMPLE), options: { chapter, defaultTitle: 'Nova cena' } });
    const after = store.getState().doc;
    const created = Object.values(after.scenes).filter((s) => s.title === 'Encontro na praia');
    expect(created).toHaveLength(1);
    const scene = created[0] as { id: string; nodes: { type: string; unresolved?: { reason: string } }[] };
    expect(scene.nodes.map((n) => n.type)).toEqual(['background', 'audio', 'show', 'line', 'line', 'choice']);
    expect(scene.nodes.filter((n) => n.unresolved).map((n) => n.unresolved!.reason)).toEqual(["Cenário 'praia de dia' não encontrado", "Música 'ondas' não encontrada", "Expressão 'feliz' não encontrada em Alice"]);
    expect(Object.keys(after.characters)).toHaveLength(Object.keys(doc.characters).length); // Alice já existia

    const problems = validateDocument(specs, { doc: after, root: PROJECT_ROOT, external });
    const onScene = problems.filter((p) => !before.some((b) => b.code === p.code && b.message === p.message));
    expect(onScene.filter((p) => p.code === 'W013')).toHaveLength(3);
    expect(onScene.filter((p) => p.severity === 'error').map((p) => p.code).sort()).toEqual(['R004', 'R004']); // os dois placeholders de asset
    const exported = validateDocument(specs, { doc: after, root: PROJECT_ROOT, external, export: true });
    expect(exported.filter((p) => p.code === 'W013' && p.severity === 'error')).toHaveLength(3);
    await store.dispose();
  });
});
