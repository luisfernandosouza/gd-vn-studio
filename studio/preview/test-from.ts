import { usePreviewStore } from './store';

/**
 * "Testar a partir daqui" (F4.7, #312; PP §3): começa o jogo no Preview na cena (e no nó) que o autor está
 * editando, sem rodar o começo do capítulo. Se um jogo já corre, para antes de começar de novo.
 */
export type TestFromResult = 'started' | 'no_preview' | 'not_ready' | 'failed';

export async function testFrom(target: { scene: string; node?: string | null }): Promise<{ result: TestFromResult; detail?: string }> {
  const session = usePreviewStore.getState().session;
  if (!session) return { result: 'no_preview' };
  const snap = session.getSnapshot();
  if (snap.status !== 'ready') return { result: 'not_ready' };
  try {
    if (snap.runState === 'RUNNING' || snap.runState === 'PAUSED') await session.stop();
    await session.start({ scene: target.scene, ...(target.node ? { node: target.node } : {}) });
    return { result: 'started' };
  } catch (e) {
    return { result: 'failed', detail: e instanceof Error ? e.message : String(e) };
  }
}
