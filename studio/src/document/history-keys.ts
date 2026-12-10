import type { DocumentStore } from './store';

/**
 * Atalhos globais de desfazer e refazer (F1.7, #267): Ctrl+Z / ⌘Z desfaz; Ctrl+Shift+Z, ⌘⇧Z e Ctrl+Y
 * refazem. Valem em qualquer editor e em qualquer foco, inclusive campos de texto (a digitação já vira um
 * passo de undo do documento). Um elemento com `data-native-undo` fica com o desfazer do próprio campo.
 * Devolve `true` quando tratou a tecla.
 */
export function handleHistoryKey(e: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key' | 'target' | 'preventDefault'>, store: DocumentStore): boolean {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  const key = e.key.toLowerCase();
  const redo = (key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey && e.ctrlKey);
  const undo = key === 'z' && !e.shiftKey;
  if (!undo && !redo) return false;
  const target = e.target as Element | null;
  if (target && typeof target.closest === 'function' && target.closest('[data-native-undo]')) return false;
  e.preventDefault();
  if (redo) store.redo();
  else store.undo();
  return true;
}
