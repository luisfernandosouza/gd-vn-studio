/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { uuidv7 } from '../project-manager/ids';
import { openProject } from '../project-manager/open';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { addItem, addNode, runCommand, setField } from './commands';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const ROOT = '/demo';
function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}
async function rig() {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, ROOT);
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const opened = await openProject(fs, ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  const store = createDocumentStore({ fs, root: ROOT, doc, disk, saveDelayMs: 1e9 });
  const specs = await loadValidatorSpecs();
  const errors = async () => {
    const s = store.getState().doc;
    return validateDocument(specs, { doc: s, root: ROOT, external: await readExternalFiles(fs, ROOT, s) }).filter((p) => p.severity === 'error');
  };
  return { store, errors };
}
const first = (store: DocumentStore) => {
  const sc = Object.values(store.getState().doc.scenes)[0] as { id: string; nodes: { id: string }[] };
  return sc;
};

describe('escolha montada pelos comandos do inspetor (#286)', () => {
  it('Texto + "Ir para" + efeito set boolean, montados pelos comandos do inspetor, validam sem S000', async () => {
    const { store, errors } = await rig();
    const before = (await errors()).length;
    const sc = first(store);
    const nodeId = uuidv7();
    const opt = uuidv7();
    const target = sc.nodes[sc.nodes.length - 1]!.id;
    runCommand(store, addNode, { sceneId: sc.id, type: 'choice', id: nodeId, afterId: sc.nodes[0]!.id });
    const base = { sceneId: sc.id, nodeId };
    runCommand(store, addItem, { ...base, list: 'options', item: { id: opt, text: '' } });
    runCommand(store, setField, { ...base, path: `/options/@${opt}/text`, value: 'Sim' });
    runCommand(store, setField, { ...base, path: `/options/@${opt}/goto`, value: target });
    runCommand(store, setField, { ...base, path: `/options/@${opt}/effects`, value: [{ op: 'set', variable: 'global.fishing_won', value: true }] });
    const now = await errors();
    expect(now.filter((p) => p.code === 'S000')).toEqual([]);
    expect(now.length).toBe(before);
  });
});
