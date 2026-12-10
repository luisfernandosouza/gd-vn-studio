import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useT } from '../i18n';
import { handleHistoryKey } from './history-keys';
import type { DocumentStore } from './store';

/** Desfazer e Refazer do documento, com o nome da ação no botão (F1.7, #267). */
export function HistoryButtons({ store }: { store: DocumentStore }) {
  const t = useT();
  const undoLabel = useStore(store, (s) => s.undoStack[s.undoStack.length - 1]?.label ?? null);
  const redoLabel = useStore(store, (s) => s.redoStack[s.redoStack.length - 1]?.label ?? null);
  return (
    <span className="history-buttons">
      <button
        type="button"
        disabled={undoLabel === null}
        aria-label={undoLabel === null ? t('studio/scene/undo') : t('studio/history_buttons/undo_action', { action: undoLabel })}
        title={undoLabel === null ? t('studio/history_buttons/nothing_undo') : t('studio/history_buttons/undo_action', { action: undoLabel })}
        onClick={() => store.undo()}
      >
        {t('studio/scene/undo')}
        {undoLabel !== null && <span className="history-action">{undoLabel}</span>}
      </button>
      <button
        type="button"
        disabled={redoLabel === null}
        aria-label={redoLabel === null ? t('studio/scene/redo') : t('studio/history_buttons/redo_action', { action: redoLabel })}
        title={redoLabel === null ? t('studio/history_buttons/nothing_redo') : t('studio/history_buttons/redo_action', { action: redoLabel })}
        onClick={() => store.redo()}
      >
        {t('studio/scene/redo')}
        {redoLabel !== null && <span className="history-action">{redoLabel}</span>}
      </button>
    </span>
  );
}

/** Barra do documento aberto, visível em todos os editores; liga os atalhos globais de desfazer. */
export function DocumentBar({ store }: { store: DocumentStore }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      handleHistoryKey(e, store);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);
  return (
    <div className="document-bar" role="toolbar" aria-label={t('studio/document_bar/label')}>
      <HistoryButtons store={store} />
    </div>
  );
}
