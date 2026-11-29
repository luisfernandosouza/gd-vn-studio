import { useState } from 'react';
import { PreviewPanel } from '../../preview/PreviewPanel';
import { closeDocumentSession, useDocumentSession } from '../document/session';
import { SceneEditor } from '../scene-editor/SceneEditor';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { ProjectSettings } from '../settings/ProjectSettings';
import { VariablesView } from '../variables/VariablesView';
import { ProblemsPanel } from '../validation/ProblemsPanel';
import type { ProjectFs } from './fs';
import { useProjectSession } from './session';

/** Resumo do projeto aberto. Os editores (M6-02 em diante) ocupam este lugar. */
export function OpenProjectSummary({ fs }: { fs?: ProjectFs } = {}) {
  const t = useT();
  const [view, setView] = useState<'summary' | 'settings' | 'scenes' | 'variables'>('summary');
  const store = useDocumentSession((s) => s.store);
  const current = useProjectSession((s) => s.current);
  const setCurrent = useProjectSession((s) => s.setCurrent);
  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(revealSeq);
  const [sceneTarget, setSceneTarget] = useState<{ sceneId: string; nodeId?: string } | null>(null);
  const [variableKey, setVariableKey] = useState<string | undefined>(undefined);
  // "Ir até lá": o que já tem editor abre nele; os demais editores (M6-04 em diante) observam `useReveal`
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target && (target.kind === 'project' || target.kind === 'theme')) setView('settings');
    if (target?.kind === 'scene' && store?.getState().doc.scenes[target.sceneId]) {
      setSceneTarget({ sceneId: target.sceneId, nodeId: target.nodeId });
      setView('scenes');
    }
    if (target?.kind === 'variable' && store) {
      setVariableKey(target.key);
      setView('variables');
    }
  }
  if (!current) return null;
  const { project, entities, newerMinor } = current;
  if (view === 'settings' && fs) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          Voltar ao resumo
        </button>
        <ProjectSettings fs={fs} />
      </>
    );
  }
  if (view === 'scenes' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <SceneEditor key={`${sceneTarget?.sceneId}/${sceneTarget?.nodeId}/${revealSeq}`} store={store} initialSceneId={sceneTarget?.sceneId} initialNodeId={sceneTarget?.nodeId} />
      </>
    );
  }
  if (view === 'variables' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <VariablesView key={`${variableKey}/${revealSeq}`} store={store} fs={fs} root={current.root} initialKey={variableKey} />
      </>
    );
  }
  return (
    <section className="project-manager" aria-labelledby="pm-open-title">
      <h2 id="pm-open-title">{project.title}</h2>
      <p>
        <code>{current.root}</code>
      </p>
      {newerMinor && (
        <p role="status">
          {t('studio/project/newer_minor', { version: project.format_version })}
        </p>
      )}
      <ul>
        <li>{t('studio/project/chapters', { count: entities.chapters.length })}</li>
        <li>{t('studio/project/scenes', { count: entities.scenes.length })}</li>
        <li>{t('studio/project/characters', { count: entities.characters.length })}</li>
      </ul>
      {fs && (
        <button type="button" onClick={() => setView('settings')}>
          Configurações do projeto
        </button>
      )}
      {store && (
        <button
          type="button"
          onClick={() => {
            setSceneTarget(null);
            setView('scenes');
          }}
        >
          {t('studio/scene/open')}
        </button>
      )}
      {store && (
        <button
          type="button"
          onClick={() => {
            setVariableKey(undefined);
            setView('variables');
          }}
        >
          {t('studio/vars/open')}
        </button>
      )}
      <ProblemsPanel />
      {fs && <PreviewPanel fs={fs} root={current.root} />}
      <button
        type="button"
        onClick={() => {
          void closeDocumentSession().then(() => setCurrent(null));
        }}
      >
        {t('studio/project/close')}
      </button>
    </section>
  );
}
