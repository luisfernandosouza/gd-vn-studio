import type { DocumentStore } from '../src/document';
import type { PreviewSession } from './session';
import { usePreviewStore } from './store';

/** Espera a sessão que está abrindo ficar pronta, ou falhar. */
function whenReady(session: PreviewSession): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (): boolean => {
      const { status, error } = session.getSnapshot();
      if (status === 'ready') resolve();
      else if (status === 'error' || status === 'closed') reject(new Error(error ?? status));
      else return false;
      return true;
    };
    if (settle()) return;
    const stop = session.subscribe(() => {
      if (settle()) stop();
    });
  });
}

/** Grava o que falta e devolve o Preview pronto com o projeto atual, abrindo-o se preciso; `null` sem painel para abrir. */
export async function readyPreview(store: DocumentStore): Promise<PreviewSession | null> {
  await store.flush();
  let session = usePreviewStore.getState().session;
  const status = session?.getSnapshot().status;
  if (!session || status === 'closed' || status === 'error') {
    const controls = usePreviewStore.getState().controls;
    if (!controls) return null;
    await controls.open();
    session = usePreviewStore.getState().session;
    if (!session) return null;
    await whenReady(session);
  } else {
    await whenReady(session);
    await usePreviewStore.getState().controls?.refresh();
  }
  return session;
}
