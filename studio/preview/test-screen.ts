import type { DocumentStore } from '../src/document';
import { readyPreview } from './ready';

/**
 * "Testar no jogo" do Editor de telas (UI Spec §9; PP §3, `preview.show_screen`): grava o que falta, abre o Preview se
 * preciso, manda as mudanças e mostra a tela por cima do que o jogo estiver fazendo.
 */
export type TestScreenResult = { result: 'shown' } | { result: 'no_preview' } | { result: 'failed'; detail: string };

export async function testScreen(store: DocumentStore, screen: string): Promise<TestScreenResult> {
  try {
    const session = await readyPreview(store);
    if (!session) return { result: 'no_preview' };
    await session.showScreen(screen);
    return { result: 'shown' };
  } catch (e) {
    return { result: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
