import { isTauri } from '@tauri-apps/api/core';
import { t } from '../i18n';
import { useDocumentSession } from './session';
import type { DocumentStore } from './store';

/** Quanto esperar a gravação ao fechar antes de perguntar ao autor. */
export const CLOSE_FLUSH_TIMEOUT_MS = 10_000;

/**
 * Grava agora o que estiver pendente (F1.1, #261). Devolve `null` quando o documento ficou gravado, ou a
 * mensagem do que impediu: erro de gravação ou demora acima de `timeoutMs`.
 */
export async function flushPending(store: DocumentStore | null = useDocumentSession.getState().store, timeoutMs = CLOSE_FLUSH_TIMEOUT_MS): Promise<string | null> {
  if (!store) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    const outcome = await Promise.race([store.flush().then(() => 'done' as const), timedOut]);
    if (outcome === 'timeout') return t('studio/close/timeout');
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
  }
  const { saveStatus, saveError } = store.getState();
  if (saveStatus === 'saved') return null;
  return saveError ?? t('studio/close/timeout');
}

/** Pergunta se fecha mesmo com a gravação falhando; `true` fecha. */
export type ConfirmClose = (problem: string) => Promise<boolean>;

async function nativeConfirmClose(problem: string): Promise<boolean> {
  const { ask } = await import('@tauri-apps/plugin-dialog');
  return ask(t('studio/close/unsaved', { error: problem }), {
    title: t('studio/close/title'),
    kind: 'warning',
    okLabel: t('studio/close/quit_anyway'),
    cancelLabel: t('studio/close/stay'),
  });
}

/**
 * Decide o pedido de fechar: grava o pendente e, se não conseguir, pergunta. Devolve `true` para fechar.
 * Separado do Tauri para ser testado.
 */
export async function handleCloseRequest(confirm: ConfirmClose, store?: DocumentStore | null, timeoutMs?: number): Promise<boolean> {
  const problem = await flushPending(store === undefined ? useDocumentSession.getState().store : store, timeoutMs);
  if (problem === null) return true;
  return confirm(problem);
}

/**
 * Liga a gravação ao fechar a janela do Studio. No app, o pedido de fechar espera a gravação (o Tauri só
 * destrói a janela depois do handler); fora do app, o navegador avisa quando há edição não gravada.
 * Devolve a função que desliga.
 */
export async function installCloseGuard(confirm: ConfirmClose = nativeConfirmClose): Promise<() => void> {
  if (!isTauri()) {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const store = useDocumentSession.getState().store;
      if (!store || store.getState().saveStatus === 'saved') return;
      void store.flush();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await handleCloseRequest(confirm))) event.preventDefault();
  });
}
