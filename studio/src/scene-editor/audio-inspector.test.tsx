/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { validateDocument } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import { loadValidatorSpecs } from '../validation/specs';
import { addNode, runCommand } from './commands';
import { SceneEditor } from './SceneEditor';

// Som no editor de cenas, com o inspetor renderizado e o validador de verdade: a voz da fala, os sons próprios de cada
// canal e o que sobra quando um passo de som passa de tocar para parar.

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');
const ROOT = '/demo';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
afterEach(cleanup);

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function openDemoStore(): Promise<{ store: DocumentStore; fs: MemoryFs }> {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, ROOT);
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const opened = await openProject(fs, ROOT);
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  return { store: createDocumentStore({ fs, root: ROOT, doc, disk, saveDelayMs: 1e9 }), fs };
}

async function errorCodes(store: DocumentStore, fs: MemoryFs): Promise<string[]> {
  const doc = store.getState().doc;
  const problems = validateDocument(await loadValidatorSpecs(), { doc, root: ROOT, external: await readExternalFiles(fs, ROOT, doc) });
  return problems.filter((p) => p.severity === 'error').map((p) => p.code);
}

const NODE = '019b0000-0000-7000-8000-00000000c00a';
const SOUNDS = [
  ['music/tema', 'audio_music'],
  ['sfx/porta', 'audio_sfx'],
  ['voice/oi', 'audio_voice'],
] as const;

async function openWith(type: 'line' | 'audio') {
  const { store, fs } = await openDemoStore();
  store.applyEdit(
    SOUNDS.map(([id, t]) => ({ op: 'add' as const, path: `/assets/${id.replace('/', '~1')}`, value: { path: `audio/${id}.ogg`, type: t } })),
    { label: 'sons' },
  );
  const scene = Object.values(store.getState().doc.scenes)[0] as { id: string; nodes: { id: string }[] };
  const before = await errorCodes(store, fs);
  runCommand(store, addNode, { sceneId: scene.id, type, id: NODE, afterId: scene.nodes[0]!.id });
  render(<SceneEditor store={store} initialSceneId={scene.id} initialNodeId={NODE} />);
  const side = within(document.querySelector('.se-side') as HTMLElement);
  const node = () => (store.getState().doc.scenes[scene.id]!.nodes as Record<string, unknown>[]).find((n) => n.id === NODE)!;
  const set = (label: string, value: string) => fireEvent.change(side.getByLabelText(label), { target: { value } });
  /** Ids oferecidos no topo da lista e no grupo dos outros tipos, só dos sons deste teste. */
  const offered = (label: string) => {
    const select = side.getByLabelText(label) as HTMLSelectElement;
    const mine = (o: HTMLOptionElement) => SOUNDS.some(([id]) => id === o.value);
    const all = [...select.options].filter(mine);
    return { own: all.filter((o) => o.parentElement === select).map((o) => o.value), others: all.filter((o) => o.parentElement !== select).map((o) => o.value) };
  };
  return { store, fs, side, node, set, offered, before };
}

describe('som no inspetor da cena', () => {
  it('a fala tem o campo Voz, com as vozes primeiro', async () => {
    const { node, set, offered } = await openWith('line');
    expect(offered('Voice')).toEqual({ own: ['voice/oi'], others: ['music/tema', 'sfx/porta'] });
    set('Voice', 'voice/oi');
    expect(node().voice).toBe('voice/oi');
    set('Voice', '');
    expect(node()).not.toHaveProperty('voice');
  });

  it('o passo de som separa os sons próprios do canal', async () => {
    const { set, offered } = await openWith('audio');
    set('Channel', 'music');
    expect(offered('Asset').own).toEqual(['music/tema']);
    set('Channel', 'ambient');
    expect(offered('Asset')).toEqual({ own: ['music/tema', 'sfx/porta'], others: ['voice/oi'] });
    set('Channel', 'sfx');
    expect(offered('Asset').own).toEqual(['sfx/porta']);
  });

  it('de tocar para parar: saem os campos que só valem ao tocar, num passo de desfazer', async () => {
    const { store, fs, side, node, set, before } = await openWith('audio');
    set('Channel', 'music');
    set('Asset', 'music/tema');
    set('Caption', 'música suave');
    store.applyEdit([{ op: 'add', path: `/scenes/${Object.keys(store.getState().doc.scenes)[0]}/nodes/1/censor`, value: 'skip' }], { label: 'censor' });
    expect(node().censor).toBe('skip');
    set('Action', 'stop');
    expect(Object.keys(node()).sort()).toEqual(['action', 'channel', 'id', 'type']);
    expect(side.queryByLabelText('Asset')).toBeNull();
    expect(side.getByLabelText('Channel')).toBeInTheDocument();
    expect(await errorCodes(store, fs)).toEqual(before);
    store.undo();
    expect(node()).toMatchObject({ action: 'play', asset: 'music/tema', caption: 'música suave', censor: 'skip' });
  });
});
