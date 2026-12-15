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

const NEGATED: Record<string, string> = {
  equals: 'not_equals',
  not_equals: 'equals',
  greater_than: 'less_than_or_equal',
  less_than_or_equal: 'greater_than',
  greater_than_or_equal: 'less_than',
  less_than: 'greater_than_or_equal',
};

/**
 * Como o runtime monta o `failed` (`_explain`): num `not`, ele reporta a comparação interna, que é VERDADEIRA (é por isso
 * que o `not` falhou), com o caminho terminando em `.not`; então o que precisa ficar verdadeiro é o operador negado.
 * Um `not` em outro lugar do caminho (em volta de `any`/`all`) não dá para raciocinar: `undefined` = sem ajuste seguro.
 */
export function effective(f: Failed): Failed | undefined {
  const parts = f.path.split('.');
  const nots = parts.filter((p) => p === 'not').length;
  if (nots === 0) return f;
  if (nots > 1 || parts[parts.length - 1] !== 'not') return undefined;
  const operator = f.operator !== undefined ? NEGATED[f.operator] : undefined;
  return operator ? { ...f, operator } : undefined;
}

/** Alternativa de um `any` a que a folha pertence (`conditions[1].any[0]`), ou `null` se não está num `any`. */
const alternativeOf = (path: string): { group: string; alt: string } | null => {
  const at = path.lastIndexOf('.any[');
  if (at < 0) return null;
  const end = path.indexOf(']', at);
  return end < 0 ? null : { group: path.slice(0, at), alt: path.slice(0, end + 1) };
};

/**
 * O que ajustar para a cena passar nas `conditions`. O `failed` do runtime só traz a PRIMEIRA folha falsa de uma lista
 * ou de um `all` (curto-circuito), então este plano pode ficar incompleto: quem aplica confere com
 * `preview.explain_selection({ scene })` e replaneja (ver `restart.ts`). Num `any` basta UMA alternativa: escolhe a
 * primeira que dá para satisfazer sem contrariar o que já foi escolhido.
 */
export function planMakeAvailable(cand: Candidate | undefined, env: ExplainEnv): MakePlan {
  if (!cand || cand.eligible || cand.blocked_by !== 'conditions' || !cand.failed?.length) return { adjustments: [], unfixable: [] };
  const chosen = new Map<string, unknown>();
  const unfixable: string[] = [];
  const conflicted = new Set<string>();
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const valueOf = (f: Failed): { variable: string; value: unknown } | undefined => {
    const e = effective(f);
    const value = e && e.variable !== undefined && !e.variable.startsWith('sys.') ? valueFor(e) : undefined;
    return e && e.variable !== undefined && value !== undefined ? { variable: e.variable, value } : undefined;
  };
  const take = (f: Failed): void => {
    const v = valueOf(f);
    if (!v) {
      const e = effective(f);
      unfixable.push(e ? explainFailed(e, env) : env.t('studio/avail/why/condition', { path: f.path }));
      return;
    }
    if (chosen.has(v.variable) && !same(chosen.get(v.variable), v.value)) {
      conflicted.add(v.variable);
      return;
    }
    chosen.set(v.variable, v.value);
  };
  const groups = new Map<string, Map<string, Failed[]>>();
  for (const f of cand.failed) {
    const a = alternativeOf(f.path);
    if (!a) {
      take(f);
      continue;
    }
    const alts = groups.get(a.group) ?? new Map<string, Failed[]>();
    alts.set(a.alt, [...(alts.get(a.alt) ?? []), f]);
    groups.set(a.group, alts);
  }
  for (const alts of groups.values()) {
    const fits = (leaves: Failed[]): boolean => {
      const local = new Map(chosen);
      for (const f of leaves) {
        const v = valueOf(f);
        if (!v || (local.has(v.variable) && !same(local.get(v.variable), v.value))) return false;
        local.set(v.variable, v.value);
      }
      return true;
    };
    const pick = [...alts.values()].find(fits);
    if (pick) for (const f of pick) take(f);
    else unfixable.push(...[...alts.values()][0]!.map((f) => { const e = effective(f); return e ? explainFailed(e, env) : env.t('studio/avail/why/condition', { path: f.path }); }));
  }
  for (const v of conflicted) {
    chosen.delete(v);
    unfixable.push(env.t('studio/avail/make_conflict', { variable: env.varLabel(v) }));
  }
  return { adjustments: [...chosen].map(([variable, value]) => ({ variable, value })), unfixable };
}
