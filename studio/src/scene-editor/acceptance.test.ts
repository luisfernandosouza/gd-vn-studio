/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileProject } from '../../../cli/src/bundle/compile';
import { canonicalize } from '../../../cli/src/bundle/jcs';
import { readProjectInput } from '../../preview/project-input';
import { PLUGIN_DIR, PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { openProject } from '../project-manager/open';
import { addItem, addNode, createScene, removeNode, runCommand, setBackgroundSource, setField, setSceneField } from './commands';
import type { Json, NodeType } from './nodes';

/**
 * Aceite do M6-05: as cinco cenas da demo, recriadas só com os comandos do editor de cenas, dão o
 * mesmo bundle (mesmo `content_hash`, mesmas cenas compiladas) que as cenas originais.
 */
const LIST_KEYS = ['options', 'cases', 'hotspots'] as const;

function recreate(store: DocumentStore, target: Json): void {
  const id = target.id as string;
  const nodes = target.nodes as (Json & { id: string; type: string })[];
  const temp = '00000000-0000-7000-8000-000000000000';
  runCommand(store, createScene, { id, chapter: (target.chapter as string | null) ?? null, title: target.title as string, firstNodeId: temp });
  for (const key of ['description', 'tags', 'scheduling', 'variables', 'start'] as const)
    if (target[key] !== undefined) runCommand(store, setSceneField, { sceneId: id, path: `/${key}`, value: target[key] });
  for (const node of nodes) {
    runCommand(store, addNode, { sceneId: id, type: node.type as NodeType, id: node.id });
    for (const [key, value] of Object.entries(node)) {
      if (key === 'id' || key === 'type') continue;
      if ((LIST_KEYS as readonly string[]).includes(key)) {
        for (const item of value as (Json & { id: string })[]) runCommand(store, addItem, { sceneId: id, nodeId: node.id, list: key as (typeof LIST_KEYS)[number], item });
      } else if (node.type === 'background' && key === 'set') runCommand(store, setBackgroundSource, { sceneId: id, nodeId: node.id, source: 'set', value: value as string });
      else runCommand(store, setField, { sceneId: id, nodeId: node.id, path: `/${key}`, value });
    }
  }
  runCommand(store, removeNode, { sceneId: id, nodeId: temp });
}

describe('aceite do M6-05: recriar as cenas da demo', () => {
  it('dá o mesmo bundle', async () => {
    const fs = demoMemoryFs();
    const reference = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc, disk } = await loadLogicalDocument(fs, opened.project);
    const store = createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });

    const originals = structuredClone(Object.values(doc.scenes)) as Json[];
    expect(originals).toHaveLength(5);
    // o autor apaga as cinco cenas e as refaz pelo editor
    store.applyEdit(
      originals.map((s) => ({ op: 'remove', path: `/scenes/${s.id as string}` }) as const),
      { label: 'apagar', autoTest: true },
    );
    expect(Object.keys(store.getState().doc.scenes)).toHaveLength(0);
    for (const scene of originals) recreate(store, scene);

    expect(Object.keys(store.getState().doc.scenes).sort()).toEqual(originals.map((s) => s.id as string).sort());
    await store.flush();
    await store.dispose();
    const rebuilt = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    const scenes = (c: typeof rebuilt) => (c.bundle as unknown as { scenes: Record<string, unknown> }).scenes;
    for (const [sceneId, scene] of Object.entries(scenes(reference))) expect(canonicalize(scenes(rebuilt)[sceneId] as never), sceneId).toBe(canonicalize(scene as never));
    expect(rebuilt.bundle.content_hash).toBe(reference.bundle.content_hash);
  });
});
