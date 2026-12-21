import { CATALOGS, SOURCE_LOCALE, type Params } from '../i18n/translate';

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

/** Campos cujo nome no arquivo não é o da chave de i18n do formulário. */
const FIELD_ALIAS: Record<string, string> = { kind: 'transition_kind', duration: 'transition_duration' };

/**
 * Rótulo de "Editar {campo}" com o nome que o formulário mostra; um campo sem nome para o autor vira o rótulo
 * genérico `fallback`, nunca o nome técnico do arquivo (#402).
 */
export function fieldLab(path: string, fallback: string, keys: Record<string, string> = {}): LabelRef {
  const field = path.split('/').filter((s) => s && !s.startsWith('@')).pop() ?? '';
  const key = keys[field] ?? `studio/scene/f/${FIELD_ALIAS[field] ?? field}`;
  return key in CATALOGS[SOURCE_LOCALE].strings ? lab('edit_node_field', { field: { key } }) : lab(fallback);
}

/** Traduz um rótulo com a função `t` do idioma atual. */
export function resolveLabel(t: (key: string, params?: Params) => string, label: Label): string {
  if (typeof label === 'string') return label;
  const params: Params = {};
  for (const [k, v] of Object.entries(label.params ?? {})) params[k] = typeof v === 'object' ? resolveLabel(t, v) : v;
  return t(label.key, params);
}
