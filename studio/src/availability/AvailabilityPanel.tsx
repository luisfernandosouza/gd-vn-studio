import { useState } from 'react';
import { useStore } from 'zustand';
import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { usePreviewStore } from '../../preview/store';
import { useExplainEnv } from './env';
import { explainScene, formatValue } from './explain';
import { planMakeAvailable, type Adjustment, type MakePlan } from './make-available';
import { makeSceneAvailable, type MakeResult, type RestartSession } from './restart';
import { useSchedulerFeed, type SchedulerFeed, type SchedulerSource } from './feed';
import './availability.css';

export interface AvailabilityPanelProps {
  store: DocumentStore;
  /** A cena que o autor está vendo. */
  sceneId: string;
  feed: SchedulerFeed;
  /** `false` quando não há Preview aberto: o painel explica como começar. */
  connected: boolean;
  /** Abre outra cena (as candidatas descartadas da linha do tempo). */
  onOpenScene?: (sceneId: string) => void;
  /** Recomeça o Preview na cena com as variáveis ajustadas (F4.8). Sem isto, o botão não aparece. */
  onMakeAvailable?: (sceneId: string, adjustments: Adjustment[], replan: (ev: SchedulerEvaluation) => MakePlan) => Promise<MakeResult>;
}

/**
 * Painel Disponibilidade (M6-12, Req §4): para o estado atual do Preview, diz se a cena pode ser escolhida e,
 * se não, o motivo em frase; a linha do tempo lista cada ponto de seleção com a cena escolhida e as descartadas.
 */
export function AvailabilityPanel({ store, sceneId, feed, connected, onOpenScene, onMakeAvailable }: AvailabilityPanelProps) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const env = useExplainEnv(doc, sceneId);
  const [picked, setPicked] = useState<{ base: string; index: number | 'current' | null; focus: string | null }>({ base: sceneId, index: null, focus: null });
  // trocar de cena no editor volta a seleção ao padrão
  const sel = picked.base === sceneId ? picked : { base: sceneId, index: null, focus: null };
  const { evaluations, current } = feed;
  const latest = evaluations.length - 1;
  const index = sel.index ?? (current ? 'current' : latest >= 0 ? latest : null);
  const ev: SchedulerEvaluation | null = index === 'current' ? current : index !== null ? (evaluations[index] ?? null) : null;
  const focus = sel.focus ?? sceneId;
  const verdict = ev ? explainScene(ev, focus, env) : null;
  const plan = ev && verdict?.verdict === 'blocked' ? planMakeAvailable(ev.candidates.find((c) => c.scene === focus), env) : null;
  const [making, setMaking] = useState<'idle' | 'busy' | 'failed' | 'not_running'>('idle');
  const [left, setLeft] = useState<string[]>([]);
  const make = (adjustments: Adjustment[]): void => {
    if (!onMakeAvailable) return;
    setMaking('busy');
    setLeft([]);
    const replan = (e: SchedulerEvaluation): MakePlan => planMakeAvailable(e.candidates.find((c) => c.scene === focus), env);
    onMakeAvailable(focus, adjustments, replan).then(
      (r) => {
        setMaking('idle');
        // o Preview recusou-se a dar a cena como disponível: mostra o que ainda falta, sem recomeçar
        if (r.status === 'remaining') setLeft(r.plan.unfixable.length > 0 ? r.plan.unfixable : explainScene(r.evaluation, focus, env).reasons);
        void feed.refresh(focus).then(() => choose('current', sel.focus));
      },
      (e: unknown) => setMaking(e instanceof Error && e.message === 'not_running' ? 'not_running' : 'failed'),
    );
  };
  const choose = (i: number | 'current', f: string | null = null): void => setPicked({ base: sceneId, index: i, focus: f });

  const timeline = evaluations.map((e, i) => ({ e, i })).reverse();
  const point = (e: SchedulerEvaluation): string =>
    e.chosen ? t('studio/avail/timeline/chose', { n: e.selection_count, chapter: env.chapterTitle(e.chapter), scene: env.sceneTitle(e.chosen) }) : t(`studio/avail/timeline/${e.action}`, { n: e.selection_count, chapter: env.chapterTitle(e.chapter) });

  return (
    <section className="availability" aria-label={t('studio/avail/title')}>
      <header className="av-head">
        <h3>{t('studio/avail/title')}</h3>
        <button type="button" disabled={!connected} onClick={() => void feed.refresh(focus).then(() => choose('current', sel.focus))}>
          {t('studio/avail/check')}
        </button>
      </header>
      {!connected && <p className="av-hint">{t('studio/avail/no_preview')}</p>}
      {feed.error && <p role="alert">{t('studio/avail/error', { message: feed.error })}</p>}
      {connected && !ev && <p className="av-hint">{t('studio/avail/waiting')}</p>}
      {verdict && ev && (
        <div className="av-verdict" data-verdict={verdict.verdict} role="status">
          <p className="av-headline">{verdict.headline}</p>
          <ul>
            {verdict.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          {plan && (plan.adjustments.length > 0 || plan.unfixable.length > 0) && (
            <div className="av-make">
              {plan.unfixable.length === 0 && onMakeAvailable && (
                <>
                  <p>{t('studio/avail/make_intro')}</p>
                  <ul>
                    {plan.adjustments.map((a) => (
                      <li key={a.variable}>{t('studio/avail/make_set', { variable: env.varLabel(a.variable), value: formatValue(env, a.value) })}</li>
                    ))}
                  </ul>
                  <button type="button" disabled={making === 'busy' || !connected} onClick={() => make(plan.adjustments)}>
                    {t('studio/avail/make')}
                  </button>
                  {making === 'failed' && <p role="alert">{t('studio/avail/make_failed')}</p>}
                  {making === 'not_running' && <p role="alert">{t('studio/avail/make_not_running')}</p>}
                  {left.length > 0 && (
                    <>
                      <p role="alert">{t('studio/avail/make_remaining')}</p>
                      <ul>
                        {left.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
              {plan.unfixable.length > 0 && (
                <>
                  <p>{t('studio/avail/make_cannot')}</p>
                  <ul>
                    {plan.unfixable.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {focus !== sceneId && (
            <p className="av-note">
              {t('studio/avail/viewing', { scene: env.sceneTitle(focus) })}{' '}
              <button type="button" onClick={() => choose(index ?? 'current', null)}>
                {t('studio/avail/back')}
              </button>
              {onOpenScene && (
                <button type="button" onClick={() => onOpenScene(focus)}>
                  {t('studio/avail/open_scene')}
                </button>
              )}
            </p>
          )}
        </div>
      )}
      {(timeline.length > 0 || current) && (
        <>
          <h4>{t('studio/avail/timeline')}</h4>
          <ol className="av-timeline" reversed>
            {current && (
              <li data-current="true" aria-current={index === 'current'}>
                <button type="button" onClick={() => choose('current')}>
                  {t('studio/avail/now', { chapter: env.chapterTitle(current.chapter) })}
                </button>
              </li>
            )}
            {timeline.map(({ e, i }) => (
              <li key={`${e.selection_count}-${i}`} aria-current={index === i}>
                <button type="button" onClick={() => choose(i)}>
                  {point(e)}
                </button>
                {index === i && e.candidates.some((c) => c.scene !== e.chosen) && (
                  <ul className="av-candidates" aria-label={t('studio/avail/discarded')}>
                    {e.candidates
                      .filter((c) => c.scene !== e.chosen)
                      .map((c) => (
                        <li key={c.scene}>
                          <button type="button" aria-pressed={focus === c.scene} onClick={() => choose(i, c.scene)}>
                            {env.sceneTitle(c.scene)}
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** O painel ligado à sessão do Preview aberta (`usePreviewStore`). */
export function ConnectedAvailabilityPanel({ store, sceneId, onOpenScene, source }: { store: DocumentStore; sceneId: string; onOpenScene?: (id: string) => void; source?: SchedulerSource | null }) {
  const session = usePreviewStore((s) => s.session);
  const src = source !== undefined ? source : (session as unknown as SchedulerSource | null);
  const feed = useSchedulerFeed(src);
  const makeAvailable = session ? (scene: string, adjustments: Adjustment[], replan: (ev: SchedulerEvaluation) => MakePlan) => makeSceneAvailable(session as unknown as RestartSession, scene, adjustments, replan) : undefined;
  return <AvailabilityPanel store={store} sceneId={sceneId} feed={feed} connected={src !== null} {...(onOpenScene ? { onOpenScene } : {})} {...(makeAvailable && source === undefined ? { onMakeAvailable: makeAvailable } : {})} />;
}
