import { explainFailed, type Candidate, type ExplainEnv, type Failed } from './explain';

/**
 * "Tornar esta cena disponível" (F4.8, #313; Req §4): do que `preview.explain_selection` diz que falhou nas
 * `conditions` da cena, deduz os valores das variáveis que as satisfazem. Só ajusta o que dá para ajustar com certeza;
 * o resto (limite de vezes, intervalo, grupo, prioridade, evento, `sys.*`, comparações sem resposta única) vira frase
 * em `unfixable`, e nesse caso o botão não aparece: recomeçar não resolveria.
 */
export interface Adjustment {
  variable: string;
  value: unknown;
}

export interface MakePlan {
  adjustments: Adjustment[];
  /** Frases do que variáveis não resolvem. */
  unfixable: string[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** O valor que torna a comparação verdadeira, ou `undefined` quando não há um único valor óbvio. */
export function valueFor(f: Failed): unknown {
  const e = f.expected;
  switch (f.operator) {
    case 'equals':
      return e;
    case 'not_equals':
      return typeof e === 'boolean' ? !e : isNum(e) ? e + 1 : undefined;
    case 'greater_than':
      return isNum(e) ? e + 1 : undefined;
    case 'greater_than_or_equal':
    case 'less_than_or_equal':
      return isNum(e) ? e : undefined;
    case 'less_than':
      return isNum(e) ? e - 1 : undefined;
    case 'in':
      return Array.isArray(e) && e.length > 0 ? e[0] : undefined;
    case 'contains':
      if (Array.isArray(f.actual)) return [...f.actual, e];
      return typeof f.actual === 'string' && typeof e === 'string' ? f.actual + e : undefined;
    default:
      return undefined;
  }
}

export function planMakeAvailable(cand: Candidate | undefined, env: ExplainEnv): MakePlan {
  if (!cand || cand.eligible || cand.blocked_by !== 'conditions' || !cand.failed?.length) return { adjustments: [], unfixable: [] };
  const chosen = new Map<string, unknown>();
  const unfixable: string[] = [];
  const conflicted = new Set<string>();
  for (const f of cand.failed) {
    const value = f.variable !== undefined && !f.variable.startsWith('sys.') ? valueFor(f) : undefined;
    if (f.variable === undefined || value === undefined) {
      unfixable.push(explainFailed(f, env));
      continue;
    }
    if (chosen.has(f.variable) && JSON.stringify(chosen.get(f.variable)) !== JSON.stringify(value)) {
      conflicted.add(f.variable);
      continue;
    }
    chosen.set(f.variable, value);
  }
  for (const v of conflicted) {
    chosen.delete(v);
    unfixable.push(env.t('studio/avail/make_conflict', { variable: env.varLabel(v) }));
  }
  return { adjustments: [...chosen].map(([variable, value]) => ({ variable, value })), unfixable };
}
