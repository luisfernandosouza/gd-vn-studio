/// <reference types="node" />
// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileProject } from '../../../cli/src/bundle/compile';
import { canonicalize } from '../../../cli/src/bundle/jcs';
import { readProjectInput } from '../../preview/project-input';
import { PLUGIN_DIR, PROJECT_ROOT, demoMemoryFs } from '../../preview/testing';
import { createDocumentStore, loadLogicalDocument, type DocumentStore, type Operation } from '../document';
import { openProject } from '../project-manager/open';
import { runCommand } from '../scene-editor/commands';
import {
  addAction,
  addElement,
  addLayer,
  addSetHotspot,
  createScreen,
  createSet,
  moveElement,
  newElement,
  setElementField,
  setLayerField,
  setLayerState,
  setScreenField,
  setSetHotspotField,
  type ElementType,
  type Json,
} from './model';
import { useI18n } from '../i18n';

useI18n.setState({ locale: 'pt-BR' });

/**
 * Aceite do M7-01: `ui/title.json` e `sets/beach_title.json` da demo, recriados só com os comandos do
 * Editor de telas (o que a artista faz no canvas e nos painéis), dão o mesmo bundle (mesmo `content_hash`).
 */
describe('aceite do M7-01: recriar o título e o cenário da demo', () => {
  it('dá o mesmo bundle', async () => {
    const fs = demoMemoryFs();
    const reference = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    const opened = await openProject(fs, PROJECT_ROOT);
    if (opened.status !== 'opened') throw new Error('demo não abriu');
    const { doc, disk } = await loadLogicalDocument(fs, opened.project);
    const store: DocumentStore = createDocumentStore({ fs, root: PROJECT_ROOT, doc, disk, saveDelayMs: 1e9 });

    const title = structuredClone(doc.ui.title) as Json;
    const beach = structuredClone(doc.sets.beach_title) as Json;
    expect(title).toBeTruthy();
    expect(beach).toBeTruthy();

    // a artista parte do zero: apaga a tela e o cenário
    const wipe: Operation[] = [
      { op: 'remove', path: '/ui/title' },
      { op: 'remove', path: '/sets/beach_title' },
    ];
    store.applyEdit(wipe, { label: 'apagar', autoTest: true });
    expect(store.getState().doc.ui.title).toBeUndefined();

    // ---- cenário: camadas, estados, parallax, animação e o hotspot da lâmpada
    const layers = beach.layers as Json[];
    const first = layers[0] as Json;
    runCommand(store, createSet, { id: 'beach_title', description: beach.description as string, firstLayer: { id: first.id as string, asset: first.asset as string } });
    const layerFields = (l: Json) => {
      const id = l.id as string;
      for (const [field, value] of Object.entries(l)) {
        if (['id', 'asset', 'states'].includes(field)) continue;
        runCommand(store, setLayerField, { setId: 'beach_title', layerId: id, field, value });
      }
      for (const [state, value] of Object.entries((l.states ?? {}) as Record<string, Json>)) runCommand(store, setLayerState, { setId: 'beach_title', layerId: id, state, value });
    };
    layerFields(first);
    for (const l of layers.slice(1)) {
      runCommand(store, addLayer, { setId: 'beach_title', layer: { id: l.id, asset: l.asset } });
      layerFields(l);
    }
    for (const h of (beach.hotspots ?? []) as Json[]) {
      const id = h.id as string;
      runCommand(store, addSetHotspot, { setId: 'beach_title', hotspot: { id, area: h.area } });
      for (const [field, value] of Object.entries(h)) {
        if (['id', 'area', 'on_press'].includes(field)) continue;
        runCommand(store, setSetHotspotField, { setId: 'beach_title', hotspotId: id, field, value });
      }
      for (const action of (h.on_press ?? []) as Json[]) runCommand(store, addAction, { owner: { kind: 'hotspot', setId: 'beach_title', hotspotId: id }, list: 'on_press', action });
    }
    expect(store.getState().doc.sets.beach_title).toEqual(beach);

    // ---- tela: campos, elementos da biblioteca arrastados para a posição certa, estilos, condições e ações
    runCommand(store, createScreen, { id: 'title', kind: 'title' });
    for (const field of ['set', 'music', 'transition', 'focus_start'] as const) runCommand(store, setScreenField, { screenId: 'title', field, value: title[field] });

    const place = (e: Json, parentId?: string) => {
      const id = e.id as string;
      const type = e.type as ElementType;
      const created = newElement(type, id);
      runCommand(store, addElement, { screenId: 'title', element: created, parentId });
      // o que o elemento novo traz e a tela de referência não tem sai; o resto o autor preenche
      for (const key of Object.keys(created)) if (!['id', 'type', 'children'].includes(key) && !(key in e)) runCommand(store, setElementField, { screenId: 'title', elementId: id, field: key, value: undefined });
      for (const [field, value] of Object.entries(e)) {
        if (['id', 'type', 'children', 'actions', 'position'].includes(field)) continue;
        runCommand(store, setElementField, { screenId: 'title', elementId: id, field, value });
      }
      if (e.position && !parentId) runCommand(store, moveElement, { screenId: 'title', elementId: id, position: e.position as [number, number] });
      for (const action of (e.actions ?? []) as Json[]) runCommand(store, addAction, { owner: { kind: 'screen', screenId: 'title', elementId: id }, list: 'actions', action });
      for (const child of (e.children ?? []) as Json[]) place(child, id);
    };
    for (const e of title.elements as Json[]) place(e);
    for (const action of (title.on_open ?? []) as Json[]) runCommand(store, addAction, { owner: { kind: 'screen', screenId: 'title' }, list: 'on_open', action });

    expect(store.getState().doc.ui.title).toEqual(title);

    await store.flush();
    await store.dispose();
    const rebuilt = compileProject(await readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    expect(canonicalize(rebuilt.bundle as never)).toBe(canonicalize(reference.bundle as never));
    expect(rebuilt.bundle.content_hash).toBe(reference.bundle.content_hash);
  });
});
