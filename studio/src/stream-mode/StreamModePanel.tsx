import './stream-mode.css';
import { useId, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { clearStepMark, collectMarks, type StreamMark } from './model';
import { useStreamView } from './view';

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

const SECTIONS = [
  { key: 'assets', title: 'studio/stream/assets_title', empty: 'studio/stream/assets_empty' },
  { key: 'texts', title: 'studio/stream/texts_title', empty: 'studio/stream/texts_empty' },
  { key: 'steps', title: 'studio/stream/steps_title', empty: 'studio/stream/steps_empty' },
] as const;

export interface StreamModePanelProps {
  store?: DocumentStore;
}

/** Painel "Modo stream" (Req §11.2): tudo que está marcado, com atalho para cada item, e o interruptor "Ver como modo stream". */
export function StreamModePanel({ store: given }: StreamModePanelProps) {
  const t = useT();
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const on = useStreamView((s) => s.on);
  const setOn = useStreamView((s) => s.setOn);
  const reveal = useReveal((s) => s.reveal);
  const switchId = useId();
  const [error, setError] = useState<string | null>(null);
  if (!store || !doc) return null;

  const marks = collectMarks(doc);
  const clear = (m: StreamMark): void => {
    if (!m.ignored) return;
    setError(null);
    try {
      store.run(clearStepMark, m.ignored);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="stream-panel" aria-labelledby="sm-title">
      <h2 id="sm-title">{t('studio/stream/title')}</h2>
      <p className="ps-desc">{t('studio/stream/intro')}</p>
      <label className="sm-switch" htmlFor={switchId}>
        <input id={switchId} type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
        {t('studio/stream/switch')}
      </label>
      <p role="status" className="ps-desc">
        {on ? t('studio/stream/on_note') : t('studio/stream/off_note')}
      </p>
      {error && <p role="alert">{error}</p>}
      <p>{marks.total === 0 ? t('studio/stream/none') : t(marks.total === 1 ? 'studio/stream/count_one' : 'studio/stream/count_many', { count: marks.total })}</p>
      {SECTIONS.map((s) => {
        const items = marks[s.key];
        return (
          <section key={s.key} aria-label={t(s.title)} className="sm-section">
            <h3>
              {t(s.title)} <span className="sm-count">{items.length}</span>
            </h3>
            {items.length === 0 ? (
              <p className="ps-desc">{t(s.empty)}</p>
            ) : (
              <ul>
                {items.map((m) => (
                  <li key={m.key} data-kind={m.kind}>
                    <span className="sm-where">{m.where}</span>
                    <span className="sm-what">{m.what}</span>
                    <span className={`sm-effect${m.ignored ? ' sm-warn' : ''}`}>{m.effect}</span>
                    <button type="button" aria-label={t('studio/stream/go_label', { where: m.where, what: m.what })} onClick={() => reveal(m.target)}>
                      {t('studio/stream/go')}
                    </button>
                    {m.ignored && (
                      <button type="button" aria-label={t('studio/stream/clear_label', { what: m.what })} onClick={() => clear(m)}>
                        {t('studio/stream/clear')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
