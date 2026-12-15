import type { Params } from '../i18n/translate';

/**
 * Rótulo de uma ação no histórico de Desfazer/Refazer (#288). Um rótulo é uma chave de i18n com parâmetros
 * (traduzida só ao exibir, então trocar o idioma da interface atualiza o que já está no histórico) ou um texto
 * pronto (rótulos mandados por plugins). Um parâmetro também pode ser outro rótulo (`LabelRef`).
 */
export interface LabelRef {
  key: string;
  params?: Record<string, string | number | LabelRef>;
}
export type Label = string | LabelRef;

/** Rótulo de histórico: `lab('add_node')` usa a chave `studio/hist/add_node` nos 9 idiomas. */
export function lab(name: string, params?: LabelRef['params']): LabelRef {
  return { key: `studio/hist/${name}`, params };
}

/** Traduz um rótulo com a função `t` do idioma atual. */
export function resolveLabel(t: (key: string, params?: Params) => string, label: Label): string {
  if (typeof label === 'string') return label;
  const params: Params = {};
  for (const [k, v] of Object.entries(label.params ?? {})) params[k] = typeof v === 'object' ? resolveLabel(t, v) : v;
  return t(label.key, params);
}
