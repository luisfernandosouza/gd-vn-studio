import type { PluginManifest } from '@vnstudio/plugin-schema';
import { useEffect, useMemo, useState } from 'react';
import { testFrom } from '../../preview/test-from';
import { useStore } from 'zustand';
import { type DocumentStore } from '../document';
import { useI18n, useT } from '../i18n';
import { useDockRequest } from '../navigation/dock';
import { stepNumbers } from './flow';
import { usesStreamMode } from '../stream-mode/model';
import { useStreamView } from '../stream-mode/view';
import { useReveal } from '../navigation/reveal';
import { useSelectionInfo } from '../navigation/selection-info';
import { localizeParams, pluginText } from '../plugin-manager/locale';
import { ErrorNotice } from '../story/ErrorNotice';
import { rememberSelection, storySelection } from '../story/selection';
import { orderedChapters, orderedScenes } from '../story/structure';
import { showInChapter } from '../story/use-scene-menu';
import { ImportScript } from '../script-import/ImportScript';
import { runCommand, setSceneField } from './commands';
import { EditorProvider, type ActivityDef, type EditorContext } from './context';
import { StoryTree } from '../story/StoryTree';
import { TitleInput } from '../story/NameInput';
import { friendlyError, type FriendlyError } from './friendly-error';
import { buildCatalog, entitySysVars } from './logic';
import type { FormSchema } from '../ui/SchemaForm';
import { GraphView } from './GraphView';
import { SearchBar } from './SearchBar';
import { SidePanel } from './SidePanel';
import { pendingDrafts, useJsonDrafts } from './json-drafts';
import { AddNodeMenu, ScriptView } from './ScriptView';
import { summarizeNode, type Json, type SceneNode } from './nodes';
import './scene-editor.css';

const entries = (o: Record<string, Json> | undefined): Json[] => Object.values(o ?? {});

/** Editor de cenas (M6-05): roteiro e grafo sobre o mesmo documento, com undo/redo do M6-02. */
export function SceneEditor({ store, initialSceneId, initialNodeId, manifests }: { store: DocumentStore; initialSceneId?: string; initialNodeId?: string; manifests?: ReadonlyMap<string, PluginManifest> }) {
  const t = useT();
  const locale = useI18n((x) => x.locale);
  const doc = useStore(store, (s) => s.doc);
  const scenes = useMemo(
    () => orderedScenes(doc),
    [doc],
  );
  const chapters = useMemo(() => orderedChapters(doc), [doc]);
  const [chosen, setChosen] = useState<string | undefined>(() => initialSceneId ?? storySelection(store).sceneId ?? orderedScenes(store.getState().doc)[0]?.id);
  const [view, setView] = useState<'script' | 'graph'>('script');
  const [selected, setSelected] = useState<string | null>(() => initialNodeId ?? (initialSceneId ? null : (storySelection(store).nodeId ?? null)));
  const [error, setError] = useState<FriendlyError | null>(null);
  const [showImport, setShowImport] = useState(false);
  const jsonDrafts = useJsonDrafts((s) => s.drafts);
  const sceneId = chosen && doc.scenes[chosen] ? chosen : scenes[0]?.id;
  const scene = sceneId ? doc.scenes[sceneId] : undefined;
  const chapterId = scenes.find((s) => s.id === sceneId)?.chapter ?? null;
  useEffect(() => rememberSelection(store, { sceneId, nodeId: selected, ...(sceneId && { chapterId }) }), [store, sceneId, selected, chapterId]);
  // chegar por "Ir até lá" ou voltar à aba mostra o passo, mesmo no fim de uma cena longa
  const [arrival] = useState(selected);
  useEffect(() => {
    if (arrival) document.querySelector(`[data-node="${arrival}"]`)?.scrollIntoView?.({ block: 'center' });
  }, [arrival]);
  const nodes = useMemo(() => (scene?.nodes ?? []) as SceneNode[], [scene]);
  // Passo em que a cena começa: `start` quando existe e aponta para um passo real; senão o primeiro (Data Model §8.1).
  const startId = nodes.find((n) => n.id === scene?.start)?.id ?? nodes[0]?.id;
  const characters = useMemo(() => entries(doc.characters).map((c) => ({ id: String(c.id), name: String(c.name ?? c.id) })), [doc.characters]);
  const streamView = useStreamView((s) => s.on);
  const streamFields = useStreamView((s) => s.fields);
  const ctx = useMemo<EditorContext | null>(() => {
    if (!sceneId) return null;
    const name = (id: string): string => characters.find((c) => c.id === id)?.name ?? id;
    const activities = [...(manifests ?? new Map<string, PluginManifest>()).values()].flatMap((m) => (m.activities ?? []).map((a) => ({ value: `${m.namespace}.${a.id}`, label: pluginText(m, locale, `activity/${a.id}/name`, a.name || a.id), plugin: m.name || m.id })));
    const labels: Record<string, string> = {};
    // o número do passo é o do Roteiro, em toda lista
    const numbers = stepNumbers(nodes, startId);
    const ordered = [...nodes].sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0));
    ordered.forEach((n) => {
      const s = summarizeNode(n, name, { t, sceneTitle: (id) => scenes.find((x) => x.id === id)?.title ?? id, activityName: (id) => activities.find((a) => a.value === id)?.label ?? id, stepName: (id) => `${numbers.get(id) ?? 0}. ${t(`studio/scene/node/${nodes.find((x) => x.id === id)?.type ?? 'line'}`)}` });
      labels[n.id] = `${numbers.get(n.id) ?? 0}. ${t(`studio/scene/node/${n.type}`)}${s ? ` — ${s.slice(0, 40)}` : ''}`;
    });
    const variables = [
      ...buildCatalog(doc, sceneId, (id) => id.replace(/^sys\./, '')),
      ...entitySysVars(doc, {
        scenePlays: (title) => t('studio/logic/sys/scene_plays', { title }),
        chapterDone: (title) => t('studio/logic/sys/chapter_done', { title }),
        ending: (name) => t('studio/logic/sys/ending', { name }),
      }),
    ];
    const characterLooks = Object.fromEntries(
      entries(doc.characters).map((c) => {
        const sprites = (c.expressions ?? {}) as Record<string, string>;
        return [String(c.id), { expressions: Object.keys(sprites), sprites, defaultExpression: typeof c.default_expression === 'string' ? c.default_expression : undefined }];
      }),
    );
    return {
      stream: streamView || streamFields || usesStreamMode(doc),
      store, sceneId, nodeIds: ordered.map((n) => n.id), nodeLabels: labels, characters, assets: Object.keys(doc.assets), sets: Object.keys(doc.sets), scenes, chapters, variables,
      assetInfo: Object.entries(doc.assets).map(([id, a]) => ({ id, type: String((a as Json).type ?? ''), path: String((a as Json).path ?? '') })),
      characterLooks,
      endings: (((doc.project as Json).endings ?? []) as Json[]).map((e) => ({ id: String(e.id), title: String(e.title ?? e.id) })),
      events: (((doc.project as Json).events ?? []) as Json[]).map((e) => ({ name: String(e.name), ...(typeof e.description === 'string' ? { description: e.description } : {}) })),
      activities,
      activityDefs: Object.fromEntries(
        [...(manifests ?? new Map<string, PluginManifest>()).values()].flatMap((m) =>
          (m.activities ?? []).map((a) => [
            `${m.namespace}.${a.id}`,
            {
              name: pluginText(m, locale, `activity/${a.id}/name`, a.name || a.id),
              params_schema: localizeParams(m, locale, a.id, a.params_schema as FormSchema | undefined),
              outcomes: [...(a.outcomes ?? [])],
              outcome_labels: Object.fromEntries((a.outcomes ?? []).map((o) => [o, pluginText(m, locale, `activity/${a.id}/outcome/${o}`, a.outcome_labels?.[o] ?? o)])),
              suggested_effects: (a.suggested_effects ?? []).map((e) => ({ id: e.id, label: pluginText(m, locale, `activity/${a.id}/suggested/${e.id}`, e.label), op: e.op, variable_type: e.variable_type, value: e.value })),
              skippable: a.skippable === true,
              default_outcome: a.default_outcome,
            } satisfies ActivityDef,
          ]),
        ),
      ),
      pluginEvents: [...(manifests ?? new Map<string, PluginManifest>()).values()].flatMap((m) => (m.events?.emits ?? []).map((e) => ({ name: e.name, plugin: m.name || m.id }))),
    };
  }, [store, sceneId, nodes, startId, characters, doc, scenes, chapters, t, manifests, locale, streamView, streamFields]);

  // rodapé de status (F5.7)
  const publishSelection = useSelectionInfo((x) => x.set);
  const selTitle = String(scene?.title ?? '');
  const selIndex = nodes.findIndex((n) => n.id === selected);
  const selNumber = selIndex >= 0 ? (stepNumbers(nodes, startId).get(nodes[selIndex]!.id) ?? 0) : 0;
  const selId = selIndex >= 0 ? nodes[selIndex]!.id : '';
  const selType = selIndex >= 0 ? nodes[selIndex]!.type : '';
  useEffect(() => {
    if (!sceneId) return publishSelection(null);
    publishSelection({ scene: selTitle, sceneId, step: selIndex >= 0 ? { id: selId, n: selNumber, total: nodes.length, type: selType } : null });
  }, [sceneId, selTitle, selIndex, selNumber, selId, selType, nodes.length, publishSelection]);
  useEffect(() => () => publishSelection(null), [publishSelection]);
  const fail = (e: unknown): void => setError(friendlyError(e));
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

  /** O passo recém-criado fica selecionado, à vista e com o cursor no texto (se for uma fala). */
  const showStep = (id: string): void => {
    setSelected(id);
    requestAnimationFrame(() => {
      const li = document.querySelector(`.se-script [data-node="${id}"]`);
      li?.scrollIntoView?.({ block: 'nearest' });
      (li?.querySelector<HTMLElement>('.se-inline textarea') ?? li?.querySelector<HTMLElement>('.se-row'))?.focus();
    });
  };

  return (
    <section
      className="scene-editor"
      aria-label={t('studio/scene/title')}
    >
      <aside className="se-scenes">
        <StoryTree
          store={store}
          here="editor"
          sceneId={sceneId}
          onScene={(id) => {
            if (id === sceneId) return;
            setChosen(id);
            setSelected(null);
          }}
          onChapter={(id) => id !== null && useReveal.getState().reveal({ kind: 'chapter', chapterId: id })}
          run={safe}
        />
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
          <EditorProvider value={ctx}>
            <header className="se-toolbar">
              <button type="button" className="se-chapter" title={t('studio/scenes/in_chapter')} aria-label={`${t('studio/scenes/in_chapter')}: ${chapters.find((c) => c.id === chapterId)?.title ?? t('studio/scenes/global')}`} onClick={() => showInChapter(sceneId)}>
                {chapters.find((c) => c.id === chapterId)?.title ?? t('studio/scenes/global')} ›
              </button>
              <TitleInput
                key={sceneId}
                label={t('studio/scene/f/title')}
                value={String(scene.title ?? '')}
                onWrite={(value) => safe(() => runCommand(store, setSceneField, { sceneId, path: '/title', value }, `${sceneId}/title`))}
              />
              <div role="tablist">
                {(['script', 'graph'] as const).map((v) => (
                  <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>
                    {t(`studio/scene/view_${v}`)}
                  </button>
                ))}
              </div>
              <TestFromButtons store={store} sceneId={sceneId} nodeId={selectedNode?.id ?? null} />
              <AddNodeMenu store={store} sceneId={sceneId} onAdded={showStep} />
            </header>
            <SearchBar
              doc={doc}
              sceneId={sceneId}
              onGo={(sid, nid) => {
                setChosen(sid);
                setSelected(nid);
                requestAnimationFrame(() => document.querySelector(`[data-node="${nid}"]`)?.scrollIntoView?.({ block: 'center' }));
              }}
            />
            {error && (
              <ErrorNotice error={error} onClose={() => setError(null)} />
            )}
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
                  <ScriptView nodes={nodes} start={startId} selected={selected} onSelect={setSelected} onAdded={showStep} onError={fail} />
                ) : (
                  <GraphView nodes={nodes} start={startId} selected={selected} onSelect={setSelected} onError={fail} />
                )}
              </div>
              <SidePanel store={store} sceneId={sceneId} selectedNode={selectedNode ?? null} start={startId} onGoNode={setSelected} onOpenScene={(id) => { setChosen(id); setSelected(null); }} emptyHint={t('studio/scene/select_hint')} />
            </div>
          </EditorProvider>
        ) : (
          <p>{t('studio/scene/empty')}</p>
        )}
      </div>
    </section>
  );
}

/**
 * "Testar desta cena" (F5) e "Testar deste passo" (Shift+F5) (F4.7, #312): abrem o Preview, se preciso, e começam na
 * cena ou no nó selecionado. O F5 é tomado aqui para o webview não recarregar a página.
 */
function TestFromButtons({ store, sceneId, nodeId }: { store: DocumentStore; sceneId: string; nodeId: string | null }) {
  const t = useT();
  const [note, setNote] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const run = async (withNode: boolean): Promise<void> => {
    // o jogo aparece no painel de baixo; na primeira vez, ele ainda precisa abrir
    useDockRequest.getState().open('preview');
    setNote({ tone: 'info', text: t('studio/scene/test_opening') });
    const r = await testFrom({ scene: sceneId, node: withNode ? nodeId : null }, store);
    setNote(
      r.result === 'started'
        ? null
        : { tone: r.result === 'failed' ? 'error' : 'info', text: r.result === 'failed' ? t('studio/scene/test_failed', { detail: r.detail ?? '' }) : t(r.result === 'no_preview' ? 'studio/scene/test_no_preview' : 'studio/scene/test_not_ready') },
    );
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'F5' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      void run(e.shiftKey && nodeId !== null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId, nodeId]);
  return (
    <>
      <button type="button" title={t('studio/scene/test_scene_hint')} onClick={() => void run(false)}>
        {t('studio/scene/test_scene')}
      </button>
      <button type="button" disabled={nodeId === null} title={t('studio/scene/test_node_hint')} onClick={() => void run(true)}>
        {t('studio/scene/test_node')}
      </button>
      {note && (
        <span role={note.tone === 'error' ? 'alert' : 'status'} className="se-test-note">
          {note.text}
        </span>
      )}
    </>
  );
}
