import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useT } from '../i18n';
import { handleHistoryKey } from './history-keys';
import { HistoryList } from './HistoryList';
import { resolveLabel } from './label';
import type { DocumentStore } from './store';

/** Desfazer e Refazer do documento, com o nome da ação no botão (F1.7, #267). */
export function HistoryButtons({ store }: { store: DocumentStore }) {
  const t = useT();
  const undoRef = useStore(store, (s) => s.undoStack[s.undoStack.length - 1]?.label ?? null);
  const redoRef = useStore(store, (s) => s.redoStack[s.redoStack.length - 1]?.label ?? null);
  const undoLabel = undoRef === null ? null : resolveLabel(t, undoRef);
  const redoLabel = redoRef === null ? null : resolveLabel(t, redoRef);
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

/**
 * Estado da gravação (F1.8, #268): "Tudo salvo", "Salvando…" (edição esperando o autosave ou gravando) e,
 * quando a gravação falha, o motivo com "Tentar de novo". O autosave continua tentando sozinho a cada 2 s.
 */
export function SaveIndicator({ store }: { store: DocumentStore }) {
  const t = useT();
  const status = useStore(store, (s) => s.saveStatus);
  const error = useStore(store, (s) => s.saveError);
  const conflict = useStore(store, (s) => s.conflict !== null);
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await store.flush();
    } finally {
      setRetrying(false);
    }
  };
  // a gravação espera a resposta do ConflictDialog: tentar de novo não adianta
  if (status === 'error' && conflict) {
    return (
      <span className="save-indicator" data-status="error">
        {error}
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="save-indicator" data-status="error" role="alert">
        {t('studio/save/error', { error: error ?? '' })}
        <button type="button" disabled={retrying} onClick={() => void retry()}>
          {t('studio/save/retry')}
        </button>
      </span>
    );
  }
  return (
    <span className="save-indicator" data-status={status} role="status" aria-live="polite">
      {t(status === 'saved' ? 'studio/save/saved' : 'studio/save/saving')}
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
      <HistoryList store={store} />
    </div>
  );
}
