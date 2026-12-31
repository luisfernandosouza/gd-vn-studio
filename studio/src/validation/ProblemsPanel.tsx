import { useStore } from 'zustand';
import { useDocumentSession } from '../document/session';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import type { Problem } from './engine';
import { galleryFixes } from '../gallery/model';
import { describePlace } from './locate';
import { storyFixes } from './story';
import { useValidationSession } from './session';
import './problems.css';

/** Lista de erros e avisos do projeto, sempre em dia. Cada item tem "Ir até lá" (Req §1.3, §6). */
export function ProblemsPanel() {
  const t = useT();
  const controller = useValidationSession((s) => s.controller);
  if (!controller) return null;
  return <Panel controller={controller} t={t} />;
}

function Panel({ controller, t }: { controller: NonNullable<ReturnType<typeof useValidationSession.getState>['controller']>; t: ReturnType<typeof useT> }) {
  const state = useStore(controller.store);
  const reveal = useReveal((s) => s.reveal);
  const target = useReveal((s) => s.target);
  const clear = useReveal((s) => s.clear);
  const docStore = useDocumentSession((s) => s.store);
  const errors = state.problems.filter((p) => p.severity === 'error');
  const warnings = state.problems.filter((p) => p.severity === 'warning');
  const summary =
    state.status === 'failed'
      ? t('studio/validation/failed', { reason: state.failure ?? '' })
      : state.status !== 'ready'
        ? t('studio/validation/running')
        : state.problems.length === 0
          ? t('studio/validation/none')
          : t('studio/validation/summary', { errors: errors.length, warnings: warnings.length });
  return (
    <section className="problems" aria-labelledby="problems-title" data-status={state.status}>
      <h3 id="problems-title">{t('studio/validation/title')}</h3>
      <p role="status" className="problems-summary">
        {summary}
      </p>
      {target && docStore && (
        <p role="status" className="problems-reveal">
          {t('studio/validation/reveal', { place: describePlace(target, docStore.getState().doc) })}{' '}
          <button type="button" onClick={clear}>
            {t('studio/validation/clear')}
          </button>
        </p>
      )}
      <ul className="problems-list">
        {[...errors, ...warnings].map((p) => (
          <ProblemItem key={p.key} problem={p} t={t} onGo={() => reveal(p.target)} />
        ))}
      </ul>
    </section>
  );
}

function ProblemItem({ problem, t, onGo }: { problem: Problem; t: ReturnType<typeof useT>; onGo: () => void }) {
  const docStore = useDocumentSession((s) => s.store);
  const fixes = docStore ? [...galleryFixes(problem.code, problem.where ?? '', problem.detail, docStore.getState().doc), ...storyFixes(problem, docStore.getState().doc)] : [];
  const kind = problem.severity === 'error' ? t('studio/validation/error') : t('studio/validation/warning');
  return (
    <li className="problem" data-severity={problem.severity} data-code={problem.code}>
      <p className="problem-message">
        <strong>{kind}:</strong> {problem.message}
      </p>
      <p className="problem-place">{t('studio/validation/where', { place: problem.place })}</p>
      <button type="button" onClick={onGo}>
        {t('studio/validation/go')}
      </button>
      {fixes.map((f) => (
        <button
          key={f.label}
          type="button"
          className="problem-fix"
          onClick={() => {
            if (!docStore) return;
            const ops = f.command.build(docStore.getState().doc, f.args as never);
            if (ops.length) docStore.applyEdit(ops, { label: typeof f.command.label === 'function' ? f.command.label(f.args as never) : f.command.label, autoTest: true });
          }}
        >
          {f.label}
        </button>
      ))}
      <details>
        <summary>{t('studio/validation/details')}</summary>
        <code>
          [{problem.code}] {problem.detail}
        </code>
      </details>
    </li>
  );
}
