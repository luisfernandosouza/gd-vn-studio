import { useEffect, useMemo, useState } from 'react';
import { UI_LOCALES, useI18n, useT } from './i18n';
import { installCloseGuard } from './document/close-guard';
import { DocumentBar } from './document/DocumentBar';
import { useDocumentSession } from './document/session';
import { notifyAppReady } from './native';
import { nativeProjectIo } from './project-manager/native-folder';
import { OpenProjectSummary } from './project-manager/OpenProject';
import { ProjectManager, type ProjectManagerProps } from './project-manager/ProjectManager';
import { useProjectSession } from './project-manager/session';
import { MediaProvider } from './media';
import { useStudioStore } from './state/studio';
import { PreferencesScreen } from './preferences/PreferencesScreen';
import { PasswordDialog } from './export/PasswordDialog';
import { UpdateBanner } from './updater/UpdateBanner';

/** Janela do Studio: sem projeto aberto, mostra o Project Manager (M6-01). Os editores chegam nas tarefas M6. */
export function App({ io }: { io?: ProjectManagerProps } = {}) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const setLocale = useI18n((s) => s.setLocale);
  const ready = useStudioStore((s) => s.ready);
  const markReady = useStudioStore((s) => s.markReady);
  const current = useProjectSession((s) => s.current);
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

  const screen = prefsOpen ? (
    <PreferencesScreen {...(current ? { project: { fs: projectIo.fs, root: current.root } } : {})} />
  ) : current ? (
    <OpenProjectSummary fs={projectIo.fs} pickFolder={projectIo.pickFolder} pickFiles={projectIo.pickFiles} />
  ) : (
    <ProjectManager fs={projectIo.fs} pickFolder={projectIo.pickFolder} />
  );

  return (
    <main className="app" data-ready={ready}>
      <UpdateBanner />
      <PasswordDialog />
      <h1>Visual Novel Studio</h1>
      <label className="app-language">
        {t('studio/language/label')}
        <select value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)}>
          {UI_LOCALES.map((l) => (
            <option key={l.code} value={l.code} lang={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" aria-pressed={prefsOpen} onClick={() => setPrefsOpen((o) => !o)}>
        {t(prefsOpen ? 'studio/prefs/back' : 'studio/prefs/open')}
      </button>
      {current && documentStore && <DocumentBar store={documentStore} />}
      {current ? <MediaProvider root={current.root}>{screen}</MediaProvider> : screen}
    </main>
  );
}
