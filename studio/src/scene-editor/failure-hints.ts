import type { VarInfo } from './logic';
import type { Json } from './nodes';

/**
 * Efeitos que podem falhar (F3.14, #306). Falha por restrição só existe com `on_overflow: reject` (Data Model §6.3): o efeito
 * que tira do que não há, soma além do máximo ou fixa um valor fora dos limites desfaz a transação inteira.
 */
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export function effectMayFail(effect: Json, vars: readonly VarInfo[]): boolean {
  const info = vars.find((v) => v.id === effect.variable);
  if (!info?.reject) return false;
  const n = num(effect.value);
  switch (effect.op) {
    case 'subtract':
      return info.min !== undefined;
    case 'add':
      return info.max !== undefined || (n !== undefined && n < 0 && info.min !== undefined);
    case 'set':
      return n === undefined ? info.min !== undefined || info.max !== undefined : (info.min !== undefined && n < info.min) || (info.max !== undefined && n > info.max);
    default:
      return false;
  }
}

/** Condição que impede a falha, quando dá para escrevê-la (valor literal): "tem pelo menos o que será tirado" ou "cabe sem passar do máximo". */
export function guardFor(effect: Json, vars: readonly VarInfo[]): Json | undefined {
  const info = vars.find((v) => v.id === effect.variable);
  const n = num(effect.value);
  if (!info?.reject || n === undefined) return undefined;
  if (effect.op === 'subtract' && info.min !== undefined) return { variable: info.id, operator: 'greater_than_or_equal', value: info.min + n };
  if (effect.op === 'add' && info.max !== undefined && n >= 0) return { variable: info.id, operator: 'less_than_or_equal', value: info.max - n };
  return undefined;
}
