import { useMemo, useState } from 'react';
import { ConnectedAvailabilityPanel } from '../availability/AvailabilityPanel';
import { useStore } from 'zustand';
import { VNError, type DocumentStore } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { ImportScript } from '../script-import/ImportScript';
import { createScene, runCommand, setSceneField } from './commands';
import { EditorCtx, type EditorContext } from './context';
import { buildCatalog, entitySysVars } from './logic';
import { GraphView } from './GraphView';
import { NodeInspector } from './NodeInspector';
import { pendingDrafts, useJsonDrafts } from './json-drafts';
import { AddNodeMenu, ScriptView } from './ScriptView';
import { summarizeNode, type Json, type SceneNode } from './nodes';
import './scene-editor.css';

const entries = (o: Record<string, Json> | undefined): Json[] => Object.values(o ?? {});

/** Editor de cenas (M6-05): roteiro e grafo sobre o mesmo documento, com undo/redo do M6-02. */
export function SceneEditor({ store, initialSceneId, initialNodeId }: { store: DocumentStore; initialSceneId?: string; initialNodeId?: string }) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const canUndo = useStore(store, (s) => s.undoStack.length > 0);
  const canRedo = useStore(store, (s) => s.redoStack.length > 0);
  const scenes = useMemo(
    () => entries(doc.scenes).map((s) => ({ id: String(s.id), title: String(s.title ?? s.id), chapter: (s.chapter as string | null) ?? null })),
    [doc.scenes],
  );
  const [chosen, setChosen] = useState<string | undefined>(initialSceneId);
  const [view, setView] = useState<'script' | 'graph'>('script');
  const [selected, setSelected] = useState<string | null>(initialNodeId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [showAvailability, setShowAvailability] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const jsonDrafts = useJsonDrafts((s) => s.drafts);
  const sceneId = chosen && doc.scenes[chosen] ? chosen : scenes[0]?.id;
  const scene = sceneId ? doc.scenes[sceneId] : undefined;
  const nodes = useMemo(() => (scene?.nodes ?? []) as SceneNode[], [scene]);
  const characters = useMemo(() => entries(doc.characters).map((c) => ({ id: String(c.id), name: String(c.name ?? c.id) })), [doc.characters]);
  const ctx = useMemo<EditorContext | null>(() => {
    if (!sceneId) return null;
    const name = (id: string): string => characters.find((c) => c.id === id)?.name ?? id;
    const labels: Record<string, string> = {};
    nodes.forEach((n, i) => {
      const s = summarizeNode(n, name);
      labels[n.id] = `${i + 1}. ${t(`studio/scene/node/${n.type}`)}${s ? ` — ${s.slice(0, 40)}` : ''}`;
    });
    const chapters = entries(doc.chapters).map((c) => ({ id: String(c.id), title: String(c.title ?? c.id) }));
    const variables = [
      ...buildCatalog(doc, sceneId, (id) => id.replace(/^sys\./, '')),
      ...entitySysVars(doc, {
        scenePlays: (title) => t('studio/logic/sys/scene_plays', { title }),
        chapterDone: (title) => t('studio/logic/sys/chapter_done', { title }),
        ending: (name) => t('studio/logic/sys/ending', { name }),
      }),
    ];
    return { store, sceneId, nodeIds: nodes.map((n) => n.id), nodeLabels: labels, characters, assets: Object.keys(doc.assets), sets: Object.keys(doc.sets), scenes, chapters, variables };
  }, [store, sceneId, nodes, characters, doc, scenes, t]);

  const fail = (e: unknown): void => setError(e instanceof VNError || e instanceof Error ? e.message : String(e));
  const safe = (fn: () => void): void => {
    setError(null);
    try {
      fn();
    } catch (e) {
      fail(e);
    }
  };
  const selectedNode = nodes.find((n) => n.id === selected) ?? null;
  // Campos JSON com texto não gravado em outros passos desta cena (F1.6): nada some sem aviso.
  const pendingJson = sceneId
    ? [...new Set(pendingDrafts(jsonDrafts, sceneId).map((k) => k.slice(sceneId.length + 1).split('/')[0] as string))].filter((id) => id !== selected && nodes.some((n) => n.id === id))
    : [];

  const newScene = (): void =>
    safe(() => {
      const id = uuidv7();
      const chapter = scenes.find((s) => s.id === sceneId)?.chapter ?? (entries(doc.chapters)[0]?.id as string | undefined) ?? null;
      runCommand(store, createScene, { id, chapter, title: t('studio/scene/default_title'), firstNodeId: uuidv7() });
      setChosen(id);
      setSelected(null);
    });

  return (
    <section
      className="scene-editor"
      aria-label={t('studio/scene/title')}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      }}
    >
      <aside className="se-scenes">
        <h2>{t('studio/scene/title')}</h2>
        <ul>
          {scenes.map((s) => (
            <li key={s.id}>
              <button type="button" aria-current={s.id === sceneId} onClick={() => { setChosen(s.id); setSelected(null); }}>
                {s.title}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={newScene}>
          {t('studio/scene/new')}
        </button>
        <button type="button" aria-pressed={showImport} onClick={() => setShowImport((v) => !v)}>
          {t('studio/import/open')}
        </button>
      </aside>
      <div className="se-main">
        {showImport && (
          <ImportScript
            store={store}
            onClose={() => setShowImport(false)}
            onImported={(ids) => {
              setChosen(ids[0]);
              setSelected(null);
              setShowImport(false);
            }}
          />
        )}
        {ctx && sceneId && scene ? (
          <EditorCtx.Provider value={ctx}>
            <header className="se-toolbar">
              <input
                aria-label={t('studio/scene/f/title')}
                value={String(scene.title ?? '')}
                onChange={(e) => safe(() => runCommand(store, setSceneField, { sceneId, path: '/title', value: e.target.value }, `${sceneId}/title`))}
              />
              <button type="button" disabled={!canUndo} onClick={() => store.undo()}>
                {t('studio/scene/undo')}
              </button>
              <button type="button" disabled={!canRedo} onClick={() => store.redo()}>
                {t('studio/scene/redo')}
              </button>
              <div role="tablist">
                {(['script', 'graph'] as const).map((v) => (
                  <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>
                    {t(`studio/scene/view_${v}`)}
                  </button>
                ))}
              </div>
              <button type="button" aria-pressed={showAvailability} onClick={() => setShowAvailability((v) => !v)}>
                {t('studio/avail/title')}
              </button>
              <AddNodeMenu />
            </header>
            {error && <p role="alert">{error}</p>}
            {pendingJson.length > 0 && (
              <div className="se-draft-notice" role="status">
                <span>{t('studio/scene/json_pending', { count: pendingJson.length })}</span>
                {pendingJson.map((id) => (
                  <button key={id} type="button" onClick={() => setSelected(id)}>
                    {ctx.nodeLabels[id] ?? id}
                  </button>
                ))}
              </div>
            )}
            <div className="se-body">
              <div className="se-view">
                {view === 'script' ? (
                  <ScriptView nodes={nodes} selected={selected} onSelect={setSelected} onError={fail} />
                ) : (
                  <GraphView nodes={nodes} start={scene.start as string | undefined} selected={selected} onSelect={setSelected} onError={fail} />
                )}
              </div>
              <div className="se-side">{selectedNode ? <NodeInspector key={selectedNode.id} node={selectedNode} /> : <p>{t('studio/scene/select_hint')}</p>}
                <div hidden={!showAvailability}>
                  <ConnectedAvailabilityPanel store={store} sceneId={sceneId} onOpenScene={(id) => { setChosen(id); setSelected(null); }} />
                </div>
              </div>
            </div>
          </EditorCtx.Provider>
        ) : (
          <p>{t('studio/scene/empty')}</p>
        )}
      </div>
    </section>
  );
}
