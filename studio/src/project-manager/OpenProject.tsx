import { useState } from 'react';
import { PreviewPanel } from '../../preview/PreviewPanel';
import { closeDocumentSession } from '../document/session';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { ProjectSettings } from '../settings/ProjectSettings';
import { ProblemsPanel } from '../validation/ProblemsPanel';
import type { ProjectFs } from './fs';
import { useProjectSession } from './session';

/** Resumo do projeto aberto. Os editores (M6-02 em diante) ocupam este lugar. */
export function OpenProjectSummary({ fs }: { fs?: ProjectFs } = {}) {
  const t = useT();
  const [view, setView] = useState<'summary' | 'settings'>('summary');
  const current = useProjectSession((s) => s.current);
  const setCurrent = useProjectSession((s) => s.setCurrent);
  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(revealSeq);
  // "Ir até lá": o que já tem editor abre nele; os demais editores (M6-04 em diante) observam `useReveal`
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target && (target.kind === 'project' || target.kind === 'theme')) setView('settings');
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
