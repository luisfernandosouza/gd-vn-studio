import type { VarInfo } from './logic';
import type { Json } from './nodes';

/**
 * Efeitos que podem falhar (F3.14, #306). Falha por restrição só existe com `on_overflow: reject` (Data Model §6.3): o efeito
 * que passa de `min`/`max`, de `max_length` ou fixa um valor fora de `values` desfaz a transação inteira.
 */
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

const isNumeric = (t: string): boolean => t === 'integer' || t === 'number';

function info(effect: Json, vars: readonly VarInfo[]): VarInfo | undefined {
  const i = vars.find((v) => v.id === effect.variable);
  return i?.reject ? i : undefined;
}

/** Em que sentido o efeito empurra o valor: `up` arrisca o máximo, `down` o mínimo; `both` os dois (ou não se sabe). */
function direction(op: string, n: number | undefined): 'up' | 'down' | 'both' | 'none' {
  if (n === undefined) return op === 'add' || op === 'subtract' || op === 'multiply' ? 'both' : 'none';
  switch (op) {
    case 'add':
      return n === 0 ? 'none' : n > 0 ? 'up' : 'down';
    case 'subtract':
      return n === 0 ? 'none' : n > 0 ? 'down' : 'up';
    case 'multiply':
      return n === 1 ? 'none' : 'both';
    default:
      return 'none';
  }
}

export function effectMayFail(effect: Json, vars: readonly VarInfo[]): boolean {
  const i = info(effect, vars);
  if (!i) return false;
  const n = num(effect.value);
  const op = String(effect.op);
  if (i.type === 'string') {
    if (i.maxLength === undefined || op !== 'set') return false;
    return typeof effect.value === 'string' ? effect.value.length > i.maxLength : true;
  }
  if (!isNumeric(i.type)) return false;
  if (op === 'set') {
    if (n === undefined) return i.min !== undefined || i.max !== undefined;
    return (i.min !== undefined && n < i.min) || (i.max !== undefined && n > i.max);
  }
  const d = direction(op, n);
  if (d === 'none') return false;
  return ((d === 'up' || d === 'both') && i.max !== undefined) || ((d === 'down' || d === 'both') && i.min !== undefined);
}

/** Condições que impedem a falha, quando dá para escrevê-las (valor literal). Vazio se não houver como (ex.: `set` fora dos limites). */
export function guardsFor(effect: Json, vars: readonly VarInfo[]): Json[] {
  const i = info(effect, vars);
  const n = num(effect.value);
  if (!i || !isNumeric(i.type) || n === undefined) return [];
  const op = String(effect.op);
  const le = (value: number): Json => ({ variable: i.id, operator: 'less_than_or_equal', value });
  const ge = (value: number): Json => ({ variable: i.id, operator: 'greater_than_or_equal', value });
  const out: Json[] = [];
  const up = (): void => {
    if (i.max === undefined) return;
    out.push(le(op === 'subtract' ? i.max + n : i.max - n));
  };
  const down = (): void => {
    if (i.min === undefined) return;
    out.push(ge(op === 'subtract' ? i.min + n : i.min - n));
  };
  if (op === 'add' || op === 'subtract') {
    const d = direction(op, n);
    if (d === 'up') up();
    else if (d === 'down') down();
  } else if (op === 'multiply' && n > 0 && n !== 1) {
    // v*n <= max  ⇔  v <= max/n ; v*n >= min  ⇔  v >= min/n (n > 0 preserva o sentido).
    if (i.max !== undefined) out.push(le(i.max / n));
    if (i.min !== undefined) out.push(ge(i.min / n));
  }
  return out;
}
