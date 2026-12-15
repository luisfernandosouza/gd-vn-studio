import type { Adjustment } from './make-available';

/** O que o reinício precisa da sessão do Preview (a `PreviewSession` serve). */
export interface RestartSession {
  getSnapshot(): { status: string; runState?: string };
  getState(include?: ['variables']): Promise<{ variables?: Record<string, unknown> }>;
  stop(): Promise<void>;
  start(params: { scene: string; variables?: Record<string, unknown> }): Promise<unknown>;
}

/**
 * Recomeça o Preview na cena com as variáveis ajustadas (PP §3: `preview.start` com `variables` é o "começar daqui com
 * estas variáveis"). Mantém os valores atuais das outras variáveis, para as demais condições da cena continuarem
 * verdadeiras; `sys.*` não se grava. Se o runtime recusar o conjunto inteiro (variável derivada, por exemplo), recomeça
 * só com os ajustes.
 */
export async function restartWithVariables(session: RestartSession, scene: string, adjustments: Adjustment[]): Promise<void> {
  if (session.getSnapshot().status !== 'ready') throw new Error('not_ready');
  let current: Record<string, unknown> = {};
  try {
    current = (await session.getState(['variables'])).variables ?? {};
  } catch {
    /* sem o estado atual, vale só o que o autor pediu */
  }
  const keep = Object.fromEntries(Object.entries(current).filter(([k]) => !k.startsWith('sys.')));
  const wanted = Object.fromEntries(adjustments.map((a) => [a.variable, a.value]));
  const run = (variables: Record<string, unknown>) => session.start({ scene, variables });
  const state = session.getSnapshot().runState;
  if (state === 'RUNNING' || state === 'PAUSED') await session.stop();
  try {
    await run({ ...keep, ...wanted });
  } catch {
    if (Object.keys(keep).length === 0) throw new Error('start_failed');
    await run(wanted);
  }
}
