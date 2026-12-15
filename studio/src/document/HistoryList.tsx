import { useState } from 'react';
import { useStore } from 'zustand';
import { useT } from '../i18n';
import { resolveLabel } from './label';
import type { DocumentStore } from './store';

/**
 * Painel com a lista de ações do histórico de desfazer (F5.10, #324). As ações já refeitas ficam em cima (mais
 * distantes primeiro), depois as feitas, da mais recente para a mais antiga. Clicar numa ação volta ou avança até ela,
 * em tantos passos de Desfazer/Refazer quantos forem precisos.
 */
export function HistoryList({ store }: { store: DocumentStore }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const undoStack = useStore(store, (s) => s.undoStack);
  const redoStack = useStore(store, (s) => s.redoStack);
  const undone = [...redoStack];
  const done = [...undoStack].reverse();
  /** Desfaz ou refaz `steps` ações em sequência. */
  const jump = (kind: 'undo' | 'redo', steps: number): void => {
    for (let i = 0; i < steps; i++) {
      if (kind === 'undo') store.undo();
      else store.redo();
    }
  };
  return (
    <span className="history-list">
      <button type="button" aria-expanded={open} aria-controls="history-list-panel" onClick={() => setOpen((v) => !v)}>
        {t('studio/history_list/button')}
      </button>
      {open && (
        <div id="history-list-panel" className="history-list-panel" role="region" aria-label={t('studio/history_list/button')}>
          {undone.length + done.length === 0 ? (
            <p>{t('studio/history_list/empty')}</p>
          ) : (
            <ol>
              {undone.map((entry, i) => (
                <li key={`r${i}`} data-state="undone">
                  <button type="button" onClick={() => jump('redo', undone.length - i)}>
                    <s>{resolveLabel(t, entry.label)}</s>
                  </button>
                </li>
              ))}
              {done.map((entry, i) => (
                <li key={`d${i}`} data-state={i === 0 ? 'current' : 'done'} aria-current={i === 0 ? 'true' : undefined}>
                  <button type="button" disabled={i === 0} onClick={() => jump('undo', i)}>
                    {resolveLabel(t, entry.label)}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </span>
  );
}
