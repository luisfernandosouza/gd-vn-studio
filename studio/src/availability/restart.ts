import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import type { Adjustment, MakePlan } from './make-available';

/** O que o reinício precisa da sessão do Preview (a `PreviewSession` serve). */
export interface RestartSession {
  getSnapshot(): { status: string; runState?: string };
  getState(include?: ['variables']): Promise<{ variables?: Record<string, unknown> }>;
  setVariables(variables: Record<string, unknown>): Promise<unknown>;
  explainSelection(scene?: string): Promise<SchedulerEvaluation>;
  stop(): Promise<void>;
  start(params: { scene: string; variables?: Record<string, unknown> }): Promise<unknown>;
}

/** O que sobrou depois de ajustar: a avaliação mais recente da cena e o plano do que ainda falta. */
export type MakeResult = { status: 'done' } | { status: 'remaining'; evaluation: SchedulerEvaluation; plan: MakePlan };

const MAX_ROUNDS = 6;

/** A cena passa no Scheduler com as variáveis de agora? */
const eligible = (ev: SchedulerEvaluation, scene: string): boolean => ev.chosen === scene || ev.candidates.some((c) => c.scene === scene && c.eligible);

/**
 * "Tornar esta cena disponível" no Preview (F4.8, #313): aplica os ajustes ao jogo com `preview.set_variables` e CONFERE com
 * `preview.explain_selection({ scene })` antes de dizer que deu certo. O runtime só reporta a primeira folha falsa de uma
 * lista ou de um `all` (curto-circuito), então um ajuste pode revelar a próxima condição: replaneja por até 6 rodadas.
 * Só quando a cena fica elegível o Preview recomeça nela (PP §3: `preview.start` com `scene` e `variables`), mantendo as
 * outras variáveis (sem `sys.*`). Se sobrar algo que variável nenhuma resolve, devolve o que falta e não recomeça.
 */
export async function makeSceneAvailable(session: RestartSession, scene: string, first: Adjustment[], replan: (ev: SchedulerEvaluation) => MakePlan): Promise<MakeResult> {
  const snap = session.getSnapshot();
  if (snap.status !== 'ready') throw new Error('not_ready');
  if (snap.runState !== 'RUNNING' && snap.runState !== 'PAUSED') throw new Error('not_running');
  const wanted = new Map<string, unknown>(first.map((a) => [a.variable, a.value]));
  let evaluation: SchedulerEvaluation | null = null;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    await session.setVariables(Object.fromEntries(wanted));
    evaluation = await session.explainSelection(scene);
    if (eligible(evaluation, scene)) break;
    const plan = replan(evaluation);
    const fresh = plan.adjustments.filter((a) => !wanted.has(a.variable) || JSON.stringify(wanted.get(a.variable)) !== JSON.stringify(a.value));
    if (plan.unfixable.length > 0 || fresh.length === 0) return { status: 'remaining', evaluation, plan };
    for (const a of fresh) wanted.set(a.variable, a.value);
  }
  if (!evaluation || !eligible(evaluation, scene)) return { status: 'remaining', evaluation: evaluation as SchedulerEvaluation, plan: replan(evaluation as SchedulerEvaluation) };
  const state = await session.getState(['variables']).catch(() => ({ variables: {} as Record<string, unknown> }));
  const keep = Object.fromEntries(Object.entries(state.variables ?? {}).filter(([k]) => !k.startsWith('sys.')));
  const asked = Object.fromEntries(wanted);
  await session.stop();
  try {
    await session.start({ scene, variables: { ...keep, ...asked } });
  } catch {
    if (Object.keys(keep).length === 0) throw new Error('start_failed');
    await session.start({ scene, variables: asked });
  }
  return { status: 'done' };
}
