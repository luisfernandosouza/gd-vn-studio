import type { DocumentStore } from '../src/document';
import { usePreviewStore } from './store';
import type { PreviewSession } from './session';

/**
 * "Testar no jogo" do Editor de telas (UI Spec §9; PP §3, `preview.show_screen`): grava o que falta, abre o Preview se
 * preciso, manda as mudanças e mostra a tela por cima do que o jogo estiver fazendo.
 */
export type TestScreenResult = { result: 'shown' } | { result: 'no_preview' } | { result: 'failed'; detail: string };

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

export async function testScreen(store: DocumentStore, screen: string): Promise<TestScreenResult> {
  try {
    await store.flush();
    let session = usePreviewStore.getState().session;
    const status = session?.getSnapshot().status;
    if (!session || status === 'closed' || status === 'error') {
      const controls = usePreviewStore.getState().controls;
      if (!controls) return { result: 'no_preview' };
      await controls.open();
      session = usePreviewStore.getState().session;
      if (!session) return { result: 'no_preview' };
      await whenReady(session);
    } else {
      await whenReady(session);
      await usePreviewStore.getState().controls?.refresh();
    }
    await session.showScreen(screen);
    return { result: 'shown' };
  } catch (e) {
    return { result: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
