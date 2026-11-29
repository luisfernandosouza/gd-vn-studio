import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';
import type { Params } from '../i18n';

/**
 * Explicações em frases do painel "Por que esta cena não apareceu?" (M6-12; Req §4, RT §11, PP §4.3).
 * Modelo puro: recebe a avaliação do Scheduler como o runtime a manda (cenas e capítulos por UUID) e
 * devolve frases já traduzidas, com os nomes do projeto no lugar dos ids.
 */
export type Candidate = SchedulerEvaluation['candidates'][number];
export type Failed = NonNullable<Candidate['failed']>[number];

export interface ExplainEnv {
  t: (key: string, params?: Params) => string;
  sceneTitle: (id: string) => string;
  chapterTitle: (id: string) => string;
  /** Nome da variável como o autor a vê; o id qualificado quando o projeto não a conhece. */
  varLabel: (id: string) => string;
  /** Nome do grupo de exclusividade (descrição no capítulo), ou o próprio id. */
  groupName: (groupId: string) => string;
  /** Prioridade da cena no projeto, quando conhecida. */
  priorityOf: (sceneId: string) => number | undefined;
}

/** Valor como o autor lê: sim/não, listas separadas por vírgula, texto cru. */
export function formatValue(env: ExplainEnv, v: unknown): string {
  if (v === undefined || v === null) return env.t('studio/avail/value/none');
  if (typeof v === 'boolean') return env.t(v ? 'studio/avail/value/yes' : 'studio/avail/value/no');
  if (Array.isArray(v)) return v.map((x) => formatValue(env, x)).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const OPERATORS = new Set(['equals', 'not_equals', 'greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal', 'in', 'not_in', 'contains', 'is_default']);

/** Uma comparação falsa de `conditions` em uma frase. */
export function explainFailed(f: Failed, env: ExplainEnv): string {
  if (f.event !== undefined && f.variable === undefined) return env.t('studio/avail/why/event', { event: f.event });
  if (f.variable === undefined || f.operator === undefined || !OPERATORS.has(f.operator)) return env.t('studio/avail/why/condition', { path: f.path });
  return env.t(`studio/avail/need/${f.operator}`, {
    variable: env.varLabel(f.variable),
    expected: formatValue(env, f.expected),
    actual: formatValue(env, f.actual),
  });
}

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Por que uma candidata não foi escolhida: uma frase por regra (várias, quando mais de uma condição falhou). */
export function explainCandidate(c: Candidate, ev: SchedulerEvaluation, env: ExplainEnv): string[] {
  const { t } = env;
  const d = c.detail ?? {};
  const winner = ev.chosen && ev.chosen !== c.scene ? ev.chosen : null;
  switch (c.blocked_by) {
    case 'conditions':
      return c.failed?.length ? c.failed.map((f) => explainFailed(f, env)) : [t('studio/avail/why/conditions')];
    case 'max_plays':
      return [t('studio/avail/why/max_plays', { plays: num(d.plays) ?? '?', max: num(d.max_plays) ?? '?' })];
    case 'cooldown': {
      const last = num(d.last_selection);
      const now = num(d.selection_count);
      return [t('studio/avail/why/cooldown', { since: last !== undefined && now !== undefined ? now - last : '?', cooldown: num(d.cooldown) ?? '?' })];
    }
    case 'exclusive_group':
      return [t('studio/avail/why/exclusive_group', { group: env.groupName(String(d.group ?? '')) })];
    case 'mode_manual':
      return [t('studio/avail/why/mode_manual')];
    case 'lower_priority': {
      if (!winner) return [t('studio/avail/why/lower_priority_none')];
      const a = env.priorityOf(winner);
      const b = env.priorityOf(c.scene);
      return [a !== undefined && b !== undefined ? t('studio/avail/why/lower_priority_numbers', { scene: env.sceneTitle(winner), winner: a, own: b }) : t('studio/avail/why/lower_priority', { scene: env.sceneTitle(winner) })];
    }
    case 'tie_break':
      return [winner ? t('studio/avail/why/tie_break', { scene: env.sceneTitle(winner) }) : t('studio/avail/why/tie_break_none')];
    default:
      return [c.eligible ? t('studio/avail/why/eligible') : t('studio/avail/why/unknown')];
  }
}

/** Frase do motivo da decisão do ponto de seleção (`reason`). */
export function explainReason(ev: SchedulerEvaluation, env: ExplainEnv): string {
  const scene = ev.chosen ? env.sceneTitle(ev.chosen) : '';
  return env.t(`studio/avail/reason/${ev.reason}`, { scene });
}

export type Verdict = 'chosen' | 'blocked' | 'passed_over' | 'refused' | 'not_candidate' | 'no_candidates';

export interface SceneVerdict {
  verdict: Verdict;
  /** Resumo em uma frase. */
  headline: string;
  /** Uma frase por regra que tirou a cena da seleção. */
  reasons: string[];
}

/** O que aconteceu com `sceneId` neste ponto de seleção. */
export function explainScene(ev: SchedulerEvaluation, sceneId: string, env: ExplainEnv): SceneVerdict {
  const { t } = env;
  const title = env.sceneTitle(sceneId);
  if (ev.chosen === sceneId) return { verdict: 'chosen', headline: t('studio/avail/head/chosen', { scene: title }), reasons: [explainReason(ev, env)] };
  if (ev.request_refused?.scene === sceneId) {
    return { verdict: 'refused', headline: t('studio/avail/head/refused', { scene: title }), reasons: [t(`studio/avail/refused/${ev.request_refused.by}`)] };
  }
  const cand = ev.candidates.find((c) => c.scene === sceneId);
  if (cand) {
    const reasons = explainCandidate(cand, ev, env);
    return { verdict: cand.eligible ? 'passed_over' : 'blocked', headline: t(cand.eligible ? 'studio/avail/head/passed_over' : 'studio/avail/head/blocked', { scene: title }), reasons };
  }
  if (ev.candidates.length === 0) return { verdict: 'no_candidates', headline: t('studio/avail/head/no_candidates', { scene: title }), reasons: [explainReason(ev, env)] };
  return { verdict: 'not_candidate', headline: t('studio/avail/head/not_candidate', { scene: title }), reasons: [t('studio/avail/why/other_chapter', { chapter: env.chapterTitle(ev.chapter) })] };
}
