import { useEffect, useMemo, useState } from 'react';
import { useI18n, useT } from './i18n';
import { installCloseGuard } from './document/close-guard';
import { DocumentBar } from './document/DocumentBar';
import { closeDocumentSession, useDocumentSession } from './document/session';
import { notifyAppReady } from './native';
import { nativeProjectIo } from './project-manager/native-folder';
import { OpenProjectSummary } from './project-manager/OpenProject';
import { ProjectManager, type ProjectManagerProps } from './project-manager/ProjectManager';
import { useProjectSession } from './project-manager/session';
import { MediaProvider } from './media';
import { Menu, type MenuItem } from './ui';
import { CommandPalette } from './navigation/CommandPalette';
import { allCommands } from './navigation/palette-registry';
import { CommandSource } from './navigation/CommandSource';
import type { PaletteCommand } from './navigation/palette-filter';
import { version as STUDIO_VERSION } from '../package.json';
import { useStudioStore } from './state/studio';
import { PreferencesScreen } from './preferences/PreferencesScreen';
import { PasswordDialog } from './export/PasswordDialog';
import { UpdateBanner } from './updater/UpdateBanner';

/** Janela do Studio: sem projeto aberto, mostra o Project Manager (M6-01). Os editores chegam nas tarefas M6. */
export function App({ io }: { io?: ProjectManagerProps } = {}) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const ready = useStudioStore((s) => s.ready);
  const markReady = useStudioStore((s) => s.markReady);
  const current = useProjectSession((s) => s.current);
  const setCurrent = useProjectSession((s) => s.setCurrent);
  const documentStore = useDocumentSession((s) => s.store);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const projectIo = useMemo(() => io ?? nativeProjectIo(), [io]);

  useEffect(() => {
    markReady();
    void notifyAppReady();
  }, [markReady]);

  // Fechar a janela grava antes o que estiver pendente (F1.1).
  useEffect(() => {
    let off: (() => void) | null = null;
    let alive = true;
    void installCloseGuard().then((stop) => {
      if (alive) off = stop;
      else stop();
    });
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const body = prefsOpen ? (
    <PreferencesScreen {...(current ? { project: { fs: projectIo.fs, root: current.root } } : {})} />
  ) : current ? (
    <OpenProjectSummary fs={projectIo.fs} pickFolder={projectIo.pickFolder} pickFiles={projectIo.pickFiles} />
  ) : (
    <ProjectManager fs={projectIo.fs} pickFolder={projectIo.pickFolder} />
  );

  const screen = current ? <MediaProvider root={current.root}>{body}</MediaProvider> : body;

  const menuItems: MenuItem[] = [
    { id: 'prefs', label: t(prefsOpen ? 'studio/prefs/back' : 'studio/prefs/open'), onSelect: () => setPrefsOpen((o) => !o) },
    ...(current ? [{ id: 'close', label: t('studio/project/close'), separatorBefore: true, onSelect: () => void closeDocumentSession().then(() => setCurrent(null)) }] : []),
    { id: 'version', label: `Visual Novel Studio ${STUDIO_VERSION}`, separatorBefore: true, disabled: true, onSelect: () => undefined },
  ];

  // O que o menu do app oferece também está na paleta de comandos (F5.9, #323).
  const group = t('studio/palette/group_app');
  const appCommands = (): PaletteCommand[] => menuItems.filter((it) => !it.disabled).map((it) => ({ id: `app:${it.id}`, label: it.label, group, run: it.onSelect }));

  return (
    <main className="app" data-ready={ready}>
      <CommandSource name="app" getCommands={appCommands} />
      <CommandPalette getCommands={allCommands} />
      <UpdateBanner />
      <PasswordDialog />
      <header className="app-bar">
        <h1>{current ? current.project.title : 'Visual Novel Studio'}</h1>
        {current && documentStore && <DocumentBar store={documentStore} />}
        <Menu label={t('studio/app/menu')} items={menuItems} className="app-bar-menu" align="end" />
      </header>
      <div className={current && !prefsOpen ? 'app-content app-content-project' : 'app-content'}>{screen}</div>
    </main>
  );
}
