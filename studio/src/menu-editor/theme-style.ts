import type { LogicalDocument } from '../document';
import classicTheme from '../../../docs/specs/presets/classic/theme.json';
import type { Json } from './model';

/**
 * Tema do jogo como o runtime o resolve (`vn_ui_theme.gd`; UI Spec §2.1 e §7): o do projeto vence o do
 * preset em cada chave, e os estilos seguem `extends`. O canvas, a organização da tela e as checagens leem daqui.
 */
type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
function deepMerge(a: Dict, b: Dict): Dict {
  const out: Dict = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}

/** Estilo padrão de cada tipo de elemento (UI Spec §7.1). */
export const DEFAULT_STYLE: Record<string, string> = { button: 'button', slider: 'slider', toggle: 'toggle', select: 'select', hotspot: 'hotspot', label: 'label', slot_grid: 'slot', gallery_grid: 'slot' };

// O documento é imutável: o tema fundido vale enquanto `doc.theme` for o mesmo objeto.
const merged = new WeakMap<object, Dict>();
export function gameTheme(doc: LogicalDocument): Dict {
  const own = doc.theme as Dict;
  let theme = merged.get(own);
  if (!theme) {
    theme = deepMerge(classicTheme as Dict, own);
    merged.set(own, theme);
  }
  return theme;
}

/** Estilo com `extends` resolvido, ou `null` se o nome não existe; um ciclo é cortado onde se repete. */
export function resolveStyle(doc: LogicalDocument, name: string): Json | null {
  const styles = (gameTheme(doc).styles ?? {}) as Record<string, Json>;
  const seen = new Set<string>();
  const go = (n: string): Json | null => {
    const s = styles[n];
    if (!s || seen.has(n)) return null;
    seen.add(n);
    const parent = typeof s.extends === 'string' ? go(s.extends) : null;
    return parent ? (deepMerge(parent, s) as Json) : s;
  };
  return go(name);
}

export const styleNameOf = (e: Json): string => String(e.style ?? DEFAULT_STYLE[String(e.type)] ?? '');

export interface FontRef {
  /** Asset da fonte (`preset/font_body` é a do preset). */
  asset: string;
  size: number;
}

/** Fonte e tamanho de um estilo: os dele ou os do tema (`title_label` usa `fonts.title`). */
export function fontOf(doc: LogicalDocument, styleName: string): FontRef {
  const style = resolveStyle(doc, styleName);
  const fonts = (gameTheme(doc).fonts ?? {}) as Dict;
  const size = Number(style?.font_size ?? fonts.ui_size ?? 24);
  return { asset: String(style?.font ?? fonts[styleName === 'title_label' ? 'title' : 'ui'] ?? ''), size: Math.max(8, Math.trunc(size)) };
}

/** Margem interna `[esquerda, topo, direita, base]` da caixa do estilo. */
export function paddingOf(style: Json | null): [number, number, number, number] {
  const p = (style?.padding ?? [16, 8, 16, 8]) as number[];
  return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 0];
}

/** Cor do tema (`colors.<name>`), com a do preset por baixo. */
export const themeColor = (doc: LogicalDocument, name: string): string => String(((gameTheme(doc).colors ?? {}) as Dict)[name] ?? '#ffffff');
