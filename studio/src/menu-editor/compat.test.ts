import { describe, expect, it } from 'vitest';
import { assetUsages } from '../assets/manage';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { applyPatch, withTests, type LogicalDocument, type Operation } from '../document';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { MemoryFs } from '../project-manager/memory-fs';
import { createProject } from '../project-manager/create';
import { openProject } from '../project-manager/open';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { setEditorData, setOwnerName } from './layers';
import { screensOf, walkElements, type Json } from './model';
import { customizeScreen, PRESET_IDS, presetScreen } from './preset-screens';

// Etapa 3 do editor de telas: organizar e personalizar não pode criar problema num projeto que não o tinha.

const apply = (doc: LogicalDocument, ops: Operation[]): LogicalDocument => (ops.length ? (applyPatch(doc, withTests(doc, ops)).doc as LogicalDocument) : doc);
const idsOf = (screen: Json): string[] => {
  const ids: string[] = [];
  walkElements(screen, ({ element }) => void ids.push(String(element.id)));
  return ids;
};

async function check(fs: MemoryFs, root: string): Promise<void> {
  const opened = await openProject(fs, root);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const store = await openDocumentSession(fs, opened.project);
  const specs = await loadValidatorSpecs();
  const problems = async (doc: LogicalDocument): Promise<string[]> => validateDocument(specs, { doc, root, external: await readExternalFiles(fs, root, doc) }).map((p) => `${p.code} ${p.message}`);
  const before = store.getState().doc;
  let doc = before;
  for (const id of PRESET_IDS.filter((x) => !before.ui[x])) {
    const screen = presetScreen(doc, id);
    if (screen) doc = apply(doc, customizeScreen.build(doc, { screen }));
  }
  expect(Object.keys(doc.ui).length).toBeGreaterThan(Object.keys(before.ui).length);
  for (const s of screensOf(doc)) {
    doc = apply(doc, setOwnerName.build(doc, { section: 'ui', id: String(s.id), name: 'Nome da tela' }));
    doc = apply(doc, setEditorData.build(doc, { screenId: String(s.id), elementIds: idsOf(s), data: { name: 'Item', locked: true, hidden: true }, label: 'x' as never }));
  }
  for (const id of Object.keys(doc.sets)) doc = apply(doc, setOwnerName.build(doc, { section: 'sets', id, name: 'Nome do cenário' }));
  const known = await problems(before);
  expect((await problems(doc)).filter((p) => !known.includes(p))).toEqual([]);
  await closeDocumentSession();
}

describe('compatibilidade dos projetos', () => {
  it('a demo com todas as telas personalizadas e organizadas não ganha problema novo', () => check(demoMemoryFs(), PROJECT_ROOT));

  it('um projeto novo também não', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/novo', title: 'Projeto novo', defaultLocale: 'pt-BR' });
    await check(fs, '/novo');
  });

  it('o nome dado a um item não conta como uso de um asset com o mesmo texto', async () => {
    const opened = await openProject(demoMemoryFs(), PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('não abriu');
    const { doc } = (await openDocumentSession(demoMemoryFs(), opened.project)).getState();
    const named = apply(doc, setEditorData.build(doc, { screenId: 'title', elementIds: ['menu'], data: { name: 'ui/logo' }, label: 'x' as never }));
    expect(assetUsages(named, 'ui/logo')).toEqual(assetUsages(doc, 'ui/logo'));
    await closeDocumentSession();
  });
});
