import { useState } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { ConnectedAvailabilityPanel } from '../availability/AvailabilityPanel';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { useDockRequest } from '../navigation/dock';
import { showInChapter } from '../story/use-scene-menu';
import { useValidationSession } from '../validation/session';
import { NodeInspector } from './NodeInspector';
import { useEditorLayout } from './layout';
import type { SceneNode } from './nodes';

type Tab = 'step' | 'availability' | 'problems';

/** Problemas que o validador já achou nesta cena (a lista de sempre, filtrada); "Ir até lá" seleciona o passo. */
function SceneProblems({ sceneId, onGoNode }: { sceneId: string; onGoNode: (id: string | null) => void }) {
  const t = useT();
  const controller = useValidationSession((s) => s.controller);
  if (!controller) return <p>{t('studio/scene/side/no_problems')}</p>;
  return <ProblemList controller={controller} sceneId={sceneId} onGoNode={onGoNode} />;
}

function ProblemList({ controller, sceneId, onGoNode }: { controller: NonNullable<ReturnType<typeof useValidationSession.getState>['controller']>; sceneId: string; onGoNode: (id: string | null) => void }) {
  const t = useT();
  const state = useStore(controller.store);
  const mine = state.problems.filter((p) => p.target.kind === 'scene' && p.target.sceneId === sceneId);
  if (mine.length === 0) return <p>{state.status === 'ready' ? t('studio/scene/side/no_problems') : t('studio/validation/running')}</p>;
  return (
    <ul className="se-problems">
      {[...mine.filter((p) => p.severity === 'error'), ...mine.filter((p) => p.severity === 'warning')].map((p) => (
        <li key={p.key} data-severity={p.severity} data-code={p.code}>
          <strong>{p.severity === 'error' ? t('studio/validation/error') : t('studio/validation/warning')}:</strong> {p.message}
          <div>
            <small>{t('studio/validation/where', { place: p.place })}</small>
          </div>
          {p.target.kind === 'scene' && p.target.nodeId && (
            <button type="button" onClick={() => onGoNode(p.target.kind === 'scene' ? (p.target.nodeId ?? null) : null)}>
              {t('studio/validation/go')}
            </button>
          )}
          {p.target.kind === 'scene' && p.target.part === 'scheduling' && (
            <button type="button" onClick={() => showInChapter(sceneId)}>
              {t('studio/scenes/in_chapter')}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Painel direito do editor de cena em abas: Passo, Disponibilidade e Problemas da cena (F3.2, #294). */
export function SidePanel({ store, sceneId, selectedNode, start, onGoNode, onOpenScene, emptyHint }: { store: DocumentStore; sceneId: string; selectedNode: SceneNode | null; start?: string; onGoNode: (id: string | null) => void; onOpenScene: (id: string) => void; emptyHint: string }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('step');
  const { inspector, setInspector } = useEditorLayout();
  const count = useSceneProblemCount(sceneId);
  const openPreview = useDockRequest((s) => s.open);
  const labels: Record<Tab, string> = { step: t('studio/scene/side/step'), availability: t('studio/avail/title'), problems: count > 0 ? t('studio/scene/side/problems_n', { count }) : t('studio/scene/side/problems') };
  const onKey = (e: React.KeyboardEvent, i: number): void => {
    const tabs: Tab[] = ['step', 'availability', 'problems'];
    const next = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : -1;
    if (next >= 0) {
      e.preventDefault();
      setTab(tabs[next]!);
      document.getElementById(`se-side-tab-${tabs[next]}`)?.focus();
    }
  };
  if (!inspector) {
    return (
      <div className="se-side se-side-closed">
        <button type="button" className="se-side-toggle" aria-expanded={false} aria-label={t('studio/scene/side/show')} title={t('studio/scene/side/show')} onClick={() => setInspector(true)}>
          «
        </button>
      </div>
    );
  }
  return (
    <div className="se-side">
      <div className="se-side-head">
      <div role="tablist" aria-label={t('studio/scene/side/label')} className="se-side-tabs">
        {(['step', 'availability', 'problems'] as const).map((k, i) => (
          <button key={k} id={`se-side-tab-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls="se-side-panel" tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)} onKeyDown={(e) => onKey(e, i)}>
            {labels[k]}
          </button>
        ))}
      </div>
        <button type="button" className="se-side-toggle" aria-expanded aria-label={t('studio/scene/side/hide')} title={t('studio/scene/side/hide')} onClick={() => setInspector(false)}>
          »
        </button>
      </div>
      <div id="se-side-panel" role="tabpanel" aria-labelledby={`se-side-tab-${tab}`}>
        {tab === 'step' && (selectedNode ? <NodeInspector key={selectedNode.id} node={selectedNode} start={start} /> : <p>{emptyHint}</p>)}
        {tab === 'availability' && (
          <>
            <button type="button" onClick={() => openPreview('preview')}>
              {t('studio/scene/side/open_preview')}
            </button>
            <ConnectedAvailabilityPanel store={store} sceneId={sceneId} onOpenScene={onOpenScene} />
          </>
        )}
        {tab === 'problems' && (
          <SceneProblems
            sceneId={sceneId}
            onGoNode={(id) => {
              onGoNode(id);
              setTab('step');
            }}
          />
        )}
      </div>
    </div>
  );
}

const NO_PROBLEMS = createStore(() => ({ problems: [] as readonly { target: { kind: string; sceneId?: string } }[] }));

/** Quantos problemas a validação já achou nesta cena (o número da aba). */
function useSceneProblemCount(sceneId: string): number {
  const controller = useValidationSession((s) => s.controller);
  return useStore(controller?.store ?? NO_PROBLEMS, (st) => st.problems.filter((p) => p.target.kind === 'scene' && p.target.sceneId === sceneId).length);
}
