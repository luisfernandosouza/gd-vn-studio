import './shell.css';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { MenuEditor } from '../menu-editor/MenuEditor';
import { ExportWizard } from '../export';
import { StreamModePanel } from '../stream-mode';
import { PreviewPanel } from '../../preview/PreviewPanel';
import { useDocumentSession } from '../document/session';
import { AssetManager } from '../assets/AssetManager';
import { HistoryPanel } from '../history/HistoryPanel';
import { CharacterManager } from '../characters/CharacterManager';
import { ChapterManager } from '../chapter-manager/ChapterManager';
import { isTauri } from '@tauri-apps/api/core';
import { nativePluginIo } from '../plugin-manager/native-io';
import { restoreMissing } from '../plugin-manager/restore';
import { usePluginManifests } from '../plugin-manager/use-manifests';
import { SceneEditor } from '../scene-editor/SceneEditor';
import { useT } from '../i18n';
import type { DocumentStore } from '../document';
import { ConflictDialog } from '../document/ConflictDialog';
import { SaveIndicator } from '../document/DocumentBar';
import { useSelectionInfo } from '../navigation/selection-info';
import { useDockRequest } from '../navigation/dock';
import { useReveal } from '../navigation/reveal';
import { CommandSource } from '../navigation/CommandSource';
import type { PaletteCommand } from '../navigation/palette-filter';
import { PluginManagerScreen } from '../plugin-manager/PluginManagerScreen';
import { ProjectSettings } from '../settings/ProjectSettings';
import { VariablesView } from '../variables/VariablesView';
import { TranslationPanel } from '../translation/TranslationPanel';
import { ProblemsPanel } from '../validation/ProblemsPanel';
import { useValidationSession } from '../validation/session';
import { chapterTitle } from '../story/links';
import { orderedChapterIds } from '../story/structure';
import { SplitPane } from '../ui';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { ExtensionsDock } from '../extensions/ExtensionsDock';
import { attachErrorLog } from '../ui/error-log';
import type { ProjectFs } from './fs';
import { useProjectSession } from './session';
import { SummaryCounts } from './SummaryCounts';

/** Telas do projeto aberto: Início e um editor por aba (F2.3, #290). */
export type ProjectView = 'home' | 'scenes' | 'chapters' | 'characters' | 'variables' | 'assets' | 'menus' | 'translation' | 'plugins' | 'history' | 'stream' | 'export' | 'settings';

const TABS: { id: ProjectView; label: string; needs: 'none' | 'store' | 'fs' | 'both' }[] = [
  { id: 'home', label: 'studio/nav/home', needs: 'none' },
  { id: 'scenes', label: 'studio/scene/open', needs: 'store' },
  { id: 'chapters', label: 'studio/chapters/open', needs: 'store' },
  { id: 'characters', label: 'studio/nav/characters', needs: 'store' },
  { id: 'variables', label: 'studio/vars/open', needs: 'store' },
  { id: 'assets', label: 'studio/nav/assets', needs: 'both' },
  { id: 'menus', label: 'studio/nav/menus', needs: 'store' },
  { id: 'translation', label: 'studio/translation/title', needs: 'store' },
  { id: 'plugins', label: 'studio/nav/plugins', needs: 'both' },
  { id: 'history', label: 'studio/history/open', needs: 'both' },
  { id: 'stream', label: 'studio/nav/stream', needs: 'store' },
  { id: 'export', label: 'studio/nav/export', needs: 'both' },
  { id: 'settings', label: 'studio/nav/settings', needs: 'fs' },
];

/** Barra de abas dos editores (WAI-ARIA tabs): setas, Home e End trocam de aba; qualquer editor abre em um clique. */
function EditorTabs({ view, onSelect, tabs }: { view: ProjectView; onSelect: (v: ProjectView) => void; tabs: typeof TABS }) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const at = tabs.findIndex((x) => x.id === view);
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const target = tabs[(next + tabs.length) % tabs.length]!;
    onSelect(target.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab="${target.id}"]`)?.focus());
  };
  return (
    <div ref={list} role="tablist" aria-label={t('studio/nav/tabs')} className="editor-tabs" onKeyDown={onKeyDown}>
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" id={`tab-${tab.id}`} data-tab={tab.id} aria-selected={view === tab.id} aria-controls="editor-panel" tabIndex={view === tab.id ? 0 : -1} onClick={() => onSelect(tab.id)}>
          {t(tab.label)}
        </button>
      ))}
    </div>
  );
}

type Dock = 'problems' | 'preview' | 'extensions' | null;

/** Barra da doca: Problemas (com a contagem) e Preview, disponíveis em qualquer editor (F2.5, #292). */
function DockBar({ dock, onToggle, hasPreview, hasExtensions, store }: { dock: Dock; onToggle: (d: 'problems' | 'preview' | 'extensions') => void; hasPreview: boolean; hasExtensions: boolean; store: DocumentStore | null }) {
  const t = useT();
  const info = useSelectionInfo((s) => s.info);
  const controller = useValidationSession((s) => s.controller);
  return (
    <div className="dock-bar" role="toolbar" aria-label={t('studio/dock/bar')}>
      {controller && <ProblemsToggle controller={controller} pressed={dock === 'problems'} onClick={() => onToggle('problems')} />}
      {hasPreview && (
        <button type="button" aria-pressed={dock === 'preview'} onClick={() => onToggle('preview')}>
          {t('studio/preview/panel')}
        </button>
      )}
      {hasExtensions && (
        <button type="button" aria-pressed={dock === 'extensions'} onClick={() => onToggle('extensions')}>
          {t('studio/ext/title')}
        </button>
      )}
      {/* Rodapé de status (F5.7): seleção atual à esquerda do estado da gravação */}
      <span className="dock-status">
        {info && (
          <span className="dock-selection">
            {info.step ? t('studio/status/step', { scene: info.scene, n: info.step.n, total: info.step.total, type: t(`studio/scene/node/${info.step.type}`) }) : t('studio/status/scene', { scene: info.scene })}
          </span>
        )}
        {store && <SaveIndicator store={store} />}
      </span>
    </div>
  );
}

function ProblemsToggle({ controller, pressed, onClick }: { controller: NonNullable<ReturnType<typeof useValidationSession.getState>['controller']>; pressed: boolean; onClick: () => void }) {
  const t = useT();
  const problems = useStore(controller.store, (s) => s.problems);
  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.length - errors;
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}>
      {t('studio/validation/title')}
      {problems.length > 0 && <span className="dock-count">{t('studio/dock/counts', { errors, warnings })}</span>}
    </button>
  );
}

/** Projeto aberto: abas dos editores, a tela Início e a doca com Problemas e Preview (F2.3, #290; F2.5, #292). */
export function OpenProjectSummary({ fs, pickFolder, pickFiles }: { fs?: ProjectFs; pickFolder?: (title: string) => Promise<string | null>; pickFiles?: (title: string) => Promise<string[] | null> } = {}) {
  const t = useT();
  const [view, setView] = useState<ProjectView>('home');
  const store = useDocumentSession((s) => s.store);
  const current = useProjectSession((s) => s.current);
  const revealSeq = useReveal((s) => s.seq);
  const manifests = usePluginManifests(store, fs, current?.root);
  // projeto clonado ou cache limpo: baixa os pacotes que o lock fixa (#388); sem internet, a aba Plugins oferece de novo
  const pluginRoot = current?.root;
  useEffect(() => {
    if (!isTauri() || !store || !fs || !pluginRoot) return;
    void nativePluginIo(fs)
      .then((io) => restoreMissing(io, pluginRoot, store.getState().doc))
      .catch(() => undefined);
  }, [store, fs, pluginRoot]);
  // F6.6 (#332): os erros do projeto aberto vão para .vnstudio/logs/studio.log
  const logRoot = current?.root;
  useEffect(() => (fs && logRoot ? attachErrorLog(fs, logRoot) : undefined), [fs, logRoot]);
  const [seenReveal, setSeenReveal] = useState(revealSeq);
  const [variableKey, setVariableKey] = useState<string | undefined>(undefined);
  const [dock, setDock] = useState<Dock>(null);
  // cada painel de baixo lembra a sua altura; o jogo começa com mais espaço que uma lista
  const [split, setSplit] = useState({ problems: 0.65, preview: 0.42, extensions: 0.6 });
  // a aba Disponibilidade do editor de cena pede "Abrir Preview" (F3.2)
  const dockSeq = useDockRequest((r) => r.seq);
  const [seenDock, setSeenDock] = useState(dockSeq);
  if (seenDock !== dockSeq) {
    setSeenDock(dockSeq);
    const want = useDockRequest.getState().dock;
    if (want) setDock(want);
  }
  const [characterId, setCharacterId] = useState<string | undefined>();
  const [screenId, setScreenId] = useState<string | undefined>();
  const [chapterTarget, setChapterTarget] = useState<{ chapterId?: string; sceneId?: string } | null>(null);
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
      if (target.part === 'scheduling') {
        setChapterTarget({ sceneId: target.sceneId });
        setView('chapters');
      } else {
        setSceneTarget({ sceneId: target.sceneId, nodeId: target.nodeId });
        setView('scenes');
      }
    }
    if (target?.kind === 'chapter' && store?.getState().doc.chapters[target.chapterId]) {
      setChapterTarget({ chapterId: target.chapterId });
      setView('chapters');
    }
  }
  // as abas dividem a mesma área com rolagem: cada editor começa no topo (quem chega a um ponto rola até ele depois)
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = panel.current?.closest('.ui-split-pane');
    if (pane) pane.scrollTop = 0;
  }, [view, revealSeq]);
  if (!current) return null;
  const { project, entities, newerMinor } = current;
  const tabs = TABS.filter((tab) => tab.needs === 'none' || (tab.needs === 'store' && store) || (tab.needs === 'fs' && fs) || (tab.needs === 'both' && fs && store));
  const select = (next: ProjectView): void => {
    if (next === view) return;
    // abrir um editor pela aba começa sem alvo ("Ir até lá" é que escolhe cena, personagem, variável ou tela)
    if (next === 'scenes') setSceneTarget(null);
    if (next === 'chapters') setChapterTarget(null);
    if (next === 'characters') setCharacterId(undefined);
    if (next === 'variables') setVariableKey(undefined);
    if (next === 'menus') setScreenId(undefined);
    setView(next);
  };
  const editor = (() => {
    switch (view) {
      case 'settings':
        return fs && <ProjectSettings fs={fs} />;
      case 'assets':
        return fs && store && <AssetManager key={revealSeq} fs={fs} pickFolder={pickFolder} pickFiles={pickFiles} />;
      case 'characters':
        return store && <CharacterManager key={`${characterId}/${revealSeq}`} store={store} initialCharacterId={characterId} />;
      case 'scenes':
        return store && <SceneEditor key={`${sceneTarget?.sceneId}/${sceneTarget?.nodeId}/${revealSeq}`} store={store} initialSceneId={sceneTarget?.sceneId} initialNodeId={sceneTarget?.nodeId} manifests={manifests} />;
      case 'plugins':
        return fs && store && <PluginManagerScreen store={store} fs={fs} root={current.root} pickFiles={pickFiles} />;
      case 'history':
        return fs && store && <HistoryPanel fs={fs} root={current.root} store={store} />;
      case 'translation':
        return store && <TranslationPanel store={store} />;
      case 'variables':
        return store && <VariablesView key={`${variableKey}/${revealSeq}`} store={store} fs={fs} root={current.root} initialKey={variableKey} />;
      case 'menus':
        return store && <MenuEditor key={`${screenId}/${revealSeq}`} store={store} initialScreenId={screenId} manifests={manifests} />;
      case 'export':
        return fs && store && <ExportWizard fs={fs} store={store} onClose={() => setView('home')} />;
      case 'stream':
        return store && <StreamModePanel store={store} />;
      case 'chapters':
        return store && <ChapterManager key={`${chapterTarget?.chapterId}/${chapterTarget?.sceneId}/${revealSeq}`} store={store} initialChapterId={chapterTarget?.chapterId} initialSceneId={chapterTarget?.sceneId} />;
      default:
        return null;
    }
  })();
  const label = tabs.find((tab) => tab.id === view)?.label ?? 'studio/nav/home';
  const toggleDock = (d: 'problems' | 'preview' | 'extensions'): void => setDock((cur) => (cur === d ? null : d));
  const content = (
    <div ref={panel} id="editor-panel" role="tabpanel" aria-labelledby={`tab-${view}`} className={view === 'menus' || view === 'scenes' || view === 'chapters' ? 'editor-panel editor-panel-fill' : 'editor-panel'}>
      {view !== 'home' && editor ? (
        <ErrorBoundary scope={t(label)}>{editor}</ErrorBoundary>
      ) : (
        <div className="project-manager">
          <h2>{t('studio/nav/home')}</h2>
          <p>
            <code>{current.root}</code>
          </p>
          {newerMinor && <p role="status">{t('studio/project/newer_minor', { version: project.format_version })}</p>}
          <SummaryCounts store={store} fallback={{ chapters: entities.chapters.length, scenes: entities.scenes.length, characters: entities.characters.length }} />
        </div>
      )}
    </div>
  );
  // A doca fica fora do painel do editor: trocar de aba não a desmonta, então o Preview continua rodando (F2.5).
  const dockPanels = (
    <div className="dock-panels">
      <div hidden={dock !== 'problems'}>
        <ErrorBoundary scope={t('studio/validation/title')}>
          <ProblemsPanel />
        </ErrorBoundary>
      </div>
      {fs && (
        <div hidden={dock !== 'preview'}>
          <ErrorBoundary scope={t('studio/preview/panel')}>
            <PreviewPanel fs={fs} root={current.root} />
          </ErrorBoundary>
        </div>
      )}
      {fs && store && (
        <div hidden={dock !== 'extensions'}>
          <ErrorBoundary scope={t('studio/ext/title')}>
            <ExtensionsDock store={store} fs={fs} root={current.root} manifests={manifests} onReveal={() => setDock('extensions')} />
          </ErrorBoundary>
        </div>
      )}
    </div>
  );
  const paletteCommands = (): PaletteCommand[] => {
    const go = t('studio/palette/group_go');
    const panels = t('studio/palette/group_panels');
    const edit = t('studio/palette/group_edit');
    const out: PaletteCommand[] = tabs.map((tab) => ({ id: `tab:${tab.id}`, label: t(tab.label), group: go, run: () => select(tab.id) }));
    out.push({ id: 'dock:problems', label: t('studio/validation/title'), group: panels, run: () => setDock('problems') });
    if (fs) out.push({ id: 'dock:preview', label: t('studio/preview/panel'), group: panels, run: () => setDock('preview') });
    if (store) {
      out.push({ id: 'undo', label: t('studio/scene/undo'), group: edit, run: () => void store.undo() });
      out.push({ id: 'redo', label: t('studio/scene/redo'), group: edit, run: () => void store.redo() });
      for (const s of Object.values(store.getState().doc.scenes) as { id: string; title?: string }[]) {
        out.push({ id: `scene:${s.id}`, label: String(s.title ?? s.id), group: t('studio/palette/group_scene'), run: () => useReveal.getState().reveal({ kind: 'scene', sceneId: s.id }) });
      }
      const doc = store.getState().doc;
      for (const id of orderedChapterIds(doc)) {
        out.push({ id: `chapter:${id}`, label: chapterTitle(doc, id), group: t('studio/chapters/chapter'), run: () => useReveal.getState().reveal({ kind: 'chapter', chapterId: id }) });
      }
    }
    return out;
  };
  return (
    <section className="project-shell" aria-label={project.title}>
      {fs && store && <ConflictDialog store={store} fs={fs} root={current.root} />}
      <CommandSource name="project" getCommands={paletteCommands} />
      <EditorTabs view={view} onSelect={select} tabs={tabs} />
      <SplitPane direction="vertical" label={t('studio/dock/resize')} first={content} second={dockPanels} initial={split[dock ?? 'problems']} onChange={(v) => dock && setSplit((s) => ({ ...s, [dock]: v }))} collapseSecond={dock === null} className="project-split" />
      <DockBar store={store} dock={dock} onToggle={toggleDock} hasPreview={Boolean(fs)} hasExtensions={Boolean(fs && store && manifests.size > 0)} />
    </section>
  );
}
