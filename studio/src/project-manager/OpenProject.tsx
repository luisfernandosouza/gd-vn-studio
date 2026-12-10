import { useState } from 'react';
import { MenuEditor } from '../menu-editor/MenuEditor';
import { ExportWizard } from '../export';
import { StreamModePanel } from '../stream-mode';
import { PreviewPanel } from '../../preview/PreviewPanel';
import { closeDocumentSession, useDocumentSession } from '../document/session';
import { AssetManager } from '../assets/AssetManager';
import { HistoryPanel } from '../history/HistoryPanel';
import { CharacterManager } from '../characters/CharacterManager';
import { ChapterManager } from '../chapter-manager/ChapterManager';
import { SceneEditor } from '../scene-editor/SceneEditor';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { PluginManagerScreen } from '../plugin-manager/PluginManagerScreen';
import { ProjectSettings } from '../settings/ProjectSettings';
import { VariablesView } from '../variables/VariablesView';
import { TranslationPanel } from '../translation/TranslationPanel';
import { ProblemsPanel } from '../validation/ProblemsPanel';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import type { ProjectFs } from './fs';
import { useProjectSession } from './session';

/** Resumo do projeto aberto. Os editores (M6-02 em diante) ocupam este lugar. */
export function OpenProjectSummary({ fs, pickFolder, pickFiles }: { fs?: ProjectFs; pickFolder?: (title: string) => Promise<string | null>; pickFiles?: (title: string) => Promise<string[] | null> } = {}) {
  const t = useT();
  const [view, setView] = useState<'summary' | 'settings' | 'scenes' | 'chapters' | 'assets' | 'characters' | 'history' | 'translation' | 'plugins' | 'variables' | 'menus' | 'export' | 'stream'>('summary');
  const store = useDocumentSession((s) => s.store);
  const current = useProjectSession((s) => s.current);
  const setCurrent = useProjectSession((s) => s.setCurrent);
  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(revealSeq);
  const [variableKey, setVariableKey] = useState<string | undefined>(undefined);
  const [characterId, setCharacterId] = useState<string | undefined>();
  const [screenId, setScreenId] = useState<string | undefined>();
  const [sceneTarget, setSceneTarget] = useState<{ sceneId: string; nodeId?: string } | null>(null);
  // "Ir até lá": o que já tem editor abre nele; os demais editores (M6-04 em diante) observam `useReveal`
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target && (target.kind === 'project' || target.kind === 'theme')) setView('settings');
    if (target?.kind === 'asset' && fs) setView('assets');
    if (target?.kind === 'character' && store?.getState().doc.characters[target.characterId]) {
      setCharacterId(target.characterId);
      setView('characters');
    }
    if (target?.kind === 'variable' && store) {
      setVariableKey(target.key);
      setView('variables');
    }
    if ((target?.kind === 'ui' || target?.kind === 'set') && store) {
      setScreenId(target.kind === 'ui' ? target.screenId : undefined);
      setView('menus');
    }
    if (target?.kind === 'scene' && store?.getState().doc.scenes[target.sceneId]) {
      setSceneTarget({ sceneId: target.sceneId, nodeId: target.nodeId });
      setView('scenes');
    }
  }
  if (!current) return null;
  const { project, entities, newerMinor } = current;
  if (view === 'settings' && fs) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/settings')}>
          <ProjectSettings fs={fs} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'assets' && fs && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/assets')}>
          <AssetManager key={revealSeq} fs={fs} pickFolder={pickFolder} pickFiles={pickFiles} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'characters' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/characters')}>
          <CharacterManager key={`${characterId}/${revealSeq}`} store={store} initialCharacterId={characterId} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'scenes' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/scene/open')}>
          <SceneEditor key={`${sceneTarget?.sceneId}/${sceneTarget?.nodeId}/${revealSeq}`} store={store} initialSceneId={sceneTarget?.sceneId} initialNodeId={sceneTarget?.nodeId} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'plugins' && fs && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/plugins')}>
          <PluginManagerScreen store={store} fs={fs} root={current.root} pickFiles={pickFiles} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'history' && fs && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/history/open')}>
          <HistoryPanel fs={fs} root={current.root} store={store} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'translation' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/translation/title')}>
          <TranslationPanel store={store} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'variables' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/vars/open')}>
          <VariablesView key={`${variableKey}/${revealSeq}`} store={store} fs={fs} root={current.root} initialKey={variableKey} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'menus' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/menus')}>
          <MenuEditor key={`${screenId}/${revealSeq}`} store={store} initialScreenId={screenId} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'export' && fs && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/export')}>
          <ExportWizard fs={fs} store={store} onClose={() => setView('summary')} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'stream' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/nav/stream')}>
          <StreamModePanel store={store} />
        </ErrorBoundary>
      </>
    );
  }
  if (view === 'chapters' && store) {
    return (
      <>
        <button type="button" onClick={() => setView('summary')}>
          {t('studio/scene/back')}
        </button>
        <ErrorBoundary scope={t('studio/chapters/open')}>
          <ChapterManager store={store} />
        </ErrorBoundary>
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
          {t('studio/nav/settings')}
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
        <button type="button" onClick={() => setView('chapters')}>
          {t('studio/chapters/open')}
        </button>
      )}
      {store && (
        <button
          type="button"
          onClick={() => {
            setCharacterId(undefined);
            setView('characters');
          }}
        >
          {t('studio/nav/characters')}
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
      {store && (
        <button type="button" onClick={() => setView('translation')}>
          {t('studio/translation/title')}
        </button>
      )}
      {fs && store && (
        <button type="button" onClick={() => setView('plugins')}>
          {t('studio/nav/plugins')}
        </button>
      )}
      {fs && store && (
        <button type="button" onClick={() => setView('history')}>
          {t('studio/history/open')}
        </button>
      )}
      {fs && store && (
        <button type="button" onClick={() => setView('assets')}>
          {t('studio/nav/assets')}
        </button>
      )}
      {store && (
        <button type="button" onClick={() => {
            setScreenId(undefined);
            setView('menus');
          }}>
          {t('studio/nav/menus')}
        </button>
      )}
      {store && (
        <button type="button" onClick={() => setView('stream')}>
          {t('studio/nav/stream')}
        </button>
      )}
      {fs && store && (
        <button type="button" onClick={() => setView('export')}>
          {t('studio/nav/export')}
        </button>
      )}
      <ErrorBoundary scope={t('studio/validation/title')}>
        <ProblemsPanel />
      </ErrorBoundary>
      {fs && (
        <ErrorBoundary scope={t('studio/preview/panel')}>
          <PreviewPanel fs={fs} root={current.root} />
        </ErrorBoundary>
      )}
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
