import { useMemo, useState } from 'react';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { runCommand } from '../scene-editor/commands';
import { storySelection } from '../story/selection';
import { orderedChapterIds, orderedChapters } from '../story/structure';
import { readDocxText } from './docx';
import { parseScript } from './parse';
import { importScript, planImport } from './plan';

/** Painel "Importar roteiro" (Req §10): texto colado ou arquivo `.txt`/`.docx`, prévia e confirmação. */
export function ImportScript({ store, onImported, onClose }: { store: DocumentStore; onImported: (sceneIds: string[]) => void; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState('');
  const [analyzed, setAnalyzed] = useState<string | null>(null);
  const [chapter, setChapter] = useState<string>(() => storySelection(store).chapterId ?? orderedChapterIds(store.getState().doc)[0] ?? '');
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const doc = store.getState().doc;
  const chapters = useMemo(() => orderedChapters(doc), [doc]);
  const options = useMemo(() => ({ chapter: chapter || null, defaultTitle: t('studio/scene/default_title'), skipCharacters: skip }), [chapter, skip, t]);
  const script = useMemo(() => (analyzed === null ? null : parseScript(analyzed)), [analyzed]);
  const plan = useMemo(() => (script ? planImport(doc, script, options) : null), [script, doc, options]);

  const load = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setError(null);
    try {
      const content = /\.docx$/i.test(file.name) ? await readDocxText(new Uint8Array(await file.arrayBuffer())) : await file.text();
      setText(content);
      setAnalyzed(null);
    } catch {
      setError(t('studio/import/error_read'));
    }
  };

  const confirm = (): void => {
    if (!script || !plan?.sceneIds.length) return;
    setError(null);
    try {
      runCommand(store, importScript, { script, options });
      onImported(plan.sceneIds);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="se-import" aria-label={t('studio/import/title')}>
      <h3>{t('studio/import/title')}</h3>
      <p>{t('studio/import/hint')}</p>
      <label>
        {t('studio/import/file')}
        <input type="file" accept=".txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => void load(e.target.files?.[0])} />
      </label>
      <label>
        {t('studio/import/text')}
        <textarea
          rows={10}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAnalyzed(null);
          }}
        />
      </label>
      <label>
        {t('studio/import/chapter')}
        <select value={chapter} onChange={(e) => setChapter(e.target.value)}>
          <option value="">{t('studio/import/no_chapter')}</option>
          {chapters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={!text.trim()} onClick={() => setAnalyzed(text)}>
        {t('studio/import/analyze')}
      </button>
      {plan && (
        <div className="se-import-preview">
          <p role="status">{plan.sceneIds.length ? t('studio/import/summary', { scenes: plan.sceneIds.length, steps: plan.stepCount }) : t('studio/import/empty')}</p>
          {plan.newCharacters.length > 0 && (
            <fieldset>
              <legend>{t('studio/import/new_characters')}</legend>
              {plan.newCharacters.map((c) => (
                <label key={c.norm}>
                  <input
                    type="checkbox"
                    checked={c.create}
                    onChange={(e) => setSkip((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.delete(c.norm);
                      else next.add(c.norm);
                      return next;
                    })}
                  />
                  {c.name}
                </label>
              ))}
            </fieldset>
          )}
          {plan.unresolved.length > 0 && (
            <>
              <h4>{t('studio/import/unresolved', { count: plan.unresolved.length })}</h4>
              <ul aria-label={t('studio/import/unresolved', { count: plan.unresolved.length })}>
                {plan.unresolved.map((u, i) => (
                  <li key={i}>
                    {u.scene} · {t('studio/import/row', { row: u.row })}: {u.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          {plan.warnings.length > 0 && (
            <>
              <h4>{t('studio/import/warnings')}</h4>
              <ul>
                {plan.warnings.map((w, i) => (
                  <li key={i}>
                    {w.row ? `${t('studio/import/row', { row: w.row })}: ` : ''}
                    {w.text} — {t(`studio/import/warn/${w.reason}`)}
                  </li>
                ))}
              </ul>
            </>
          )}
          <button type="button" disabled={!plan.sceneIds.length} onClick={confirm}>
            {t('studio/import/confirm')}
          </button>
        </div>
      )}
      <button type="button" onClick={onClose}>
        {t('studio/import/cancel')}
      </button>
    </section>
  );
}
