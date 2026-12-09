import '../settings/settings.css';
import './translation.css';
import { useId, useState, useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import type { DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { nativeSheetIo, type SheetIo } from './io';
import { importTranslation, translationProgress, type ImportPlan } from './sheet';
import { exportSheet, planSheetImport, type SheetFormat } from './transfer';

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

const LANG_PATTERN = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

export interface TranslationPanelProps {
  store?: DocumentStore;
  io?: SheetIo;
}

/** "Exportar para tradução" e "Importar tradução" (Req §9): uma planilha por idioma do jogo. */
export function TranslationPanel({ store: given, io: givenIo }: TranslationPanelProps) {
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const t = useT();
  const doc = useDoc(store);
  const io = givenIo ?? nativeSheetIo();
  const langId = useId();
  const newId = useId();
  const [chosen, setChosen] = useState('');
  const [added, setAdded] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [report, setReport] = useState<{ lang: string; plan: ImportPlan } | null>(null);
  if (!store || !doc) return null;

  const source = typeof doc.project.default_locale === 'string' ? doc.project.default_locale : '';
  const declared = (Array.isArray(doc.project.locales) ? (doc.project.locales as unknown[]) : []).filter((l): l is string => typeof l === 'string' && l !== source);
  const newLang = added.trim();
  const lang = newLang || (declared.includes(chosen) ? chosen : (declared[0] ?? ''));
  const langError = newLang && (newLang === source ? t('studio/translation/err_source') : !LANG_PATTERN.test(newLang) ? t('studio/translation/err_tag') : null);
  const ready = !!lang && !langError;
  const progress = ready ? translationProgress(doc, lang) : null;

  const fail = (e: unknown) => setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });

  const doExport = async (format: SheetFormat) => {
    try {
      const out = exportSheet(doc, lang, format);
      const where = await io.saveSheet(out.fileName, out.data);
      setStatus(where ? { kind: 'ok', text: t('studio/translation/exported', { rows: out.rows, where }) } : null);
    } catch (e) {
      fail(e);
    }
  };

  const doImport = async () => {
    try {
      const picked = await io.pickSheet();
      if (!picked) return;
      const plan = planSheetImport(doc, lang, picked.bytes);
      const keys = Object.keys(plan.entries);
      if (keys.length > 0) store.run(importTranslation, { lang, entries: plan.entries });
      setReport({ lang, plan });
      setStatus({ kind: 'ok', text: keys.length > 0 ? t('studio/translation/imported', { name: picked.name, lang }) : t('studio/translation/nothing', { name: picked.name }) });
    } catch (e) {
      fail(e);
    }
  };

  const s = report?.plan.summary;
  return (
    <section className="translation-panel" aria-labelledby="tr-title">
      <h2 id="tr-title">{t('studio/translation/title')}</h2>
      <p>{t('studio/translation/intro', { source: source || '—' })}</p>
      <div className="ps-field">
        <label htmlFor={langId}>{t('studio/translation/lang_label')}</label>
        <select id={langId} value={lang} disabled={!!newLang} onChange={(e) => setChosen(e.target.value)}>
          {declared.length === 0 && <option value="">{t('studio/translation/no_lang')}</option>}
          {declared.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div className="ps-field">
        <label htmlFor={newId}>{t('studio/translation/add_label')}</label>
        <input id={newId} type="text" value={added} placeholder="ko, ru, ar, pt-BR…" aria-invalid={langError ? true : undefined} onChange={(e) => setAdded(e.target.value)} />
        {langError && <small role="alert">{langError}</small>}
        <small>{t('studio/translation/add_hint')}</small>
      </div>
      {progress && (
        <p role="status">
          {progress.stale > 0 ? t('studio/translation/progress_stale', { translated: progress.translated, total: progress.total, lang, stale: progress.stale }) : t('studio/translation/progress', { translated: progress.translated, total: progress.total, lang })}
        </p>
      )}
      <div className="tr-actions">
        <button type="button" disabled={!ready} onClick={() => void doExport('xlsx')}>
          {t('studio/translation/export_xlsx')}
        </button>
        <button type="button" disabled={!ready} onClick={() => void doExport('csv')}>
          {t('studio/translation/export_csv')}
        </button>
        <button type="button" disabled={!ready} onClick={() => void doImport()}>
          {t('studio/translation/import')}
        </button>
      </div>
      {status && <p role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}
      {s && report && (
        <>
          <h3>{t('studio/translation/summary_title', { lang: report.lang })}</h3>
          <dl className="tr-summary">
            <div>
              <dt>{t('studio/translation/added')}</dt>
              <dd>{s.added}</dd>
            </div>
            <div>
              <dt>{t('studio/translation/changed')}</dt>
              <dd>{s.changed}</dd>
            </div>
            <div>
              <dt>{t('studio/translation/stale')}</dt>
              <dd>{s.stale}</dd>
            </div>
            <div>
              <dt>{t('studio/translation/orphans')}</dt>
              <dd>{s.orphans}</dd>
            </div>
            <div>
              <dt>{t('studio/translation/invalid')}</dt>
              <dd>{s.invalidMarkup}</dd>
            </div>
          </dl>
          {report.plan.problems.length > 0 && (
            <ul className="tr-problems" aria-label={t('studio/translation/ignored')}>
              {report.plan.problems.slice(0, 200).map((p, i) => (
                <li key={`${p.key}/${i}`}>
                  <code>{p.key}</code>: {p.message}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
