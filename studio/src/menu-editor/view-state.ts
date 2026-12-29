import type { CSSProperties } from 'react';
import type { LogicalDocument } from '../document';
import type { Json } from './model';
import { resolveStyle, styleNameOf, themeColor } from './theme-style';
import { t } from '../i18n';

export type ViewState = 'normal' | 'hover' | 'pressed' | 'disabled' | 'focus';
const VIEW_STATE_IDS: ViewState[] = ['normal', 'hover', 'pressed', 'disabled', 'focus'];
/** Estados do botão no idioma da interface (lido a cada uso). */
export const viewStates = (): { id: ViewState; label: string }[] => VIEW_STATE_IDS.map((id) => ({ id, label: t(`studio/menu/vs_${id}`) }));

const pick = (table: unknown, state: ViewState): string | undefined => {
  const m = (table ?? {}) as Record<string, string>;
  return m[state] ?? m.normal;
};

const radiusOf = (style: Json): string | number => (style.shape === 'rect' ? 0 : style.shape === 'pill' || style.shape === 'circle' ? 9999 : Number(style.radius ?? 8));

/** Imagem do estilo no estado, com o corte em nove partes do asset (`nine_slice`: esquerda, topo, direita, base). */
export interface StyleImage {
  asset: string;
  slice: [number, number, number, number] | null;
}

export function styleImage(doc: LogicalDocument, e: Json, state: ViewState): StyleImage | null {
  const asset = pick(resolveStyle(doc, styleNameOf(e))?.image, state);
  if (!asset) return null;
  const slice = (doc.assets[asset] as Json | undefined)?.nine_slice;
  return { asset, slice: Array.isArray(slice) && slice.length === 4 ? (slice.map(Number) as [number, number, number, number]) : null };
}

/** Caixa do estilo em CSS, em pixels da resolução base: a imagem dele (se já há URL) ou forma, fundo e borda. */
export function skinCss(doc: LogicalDocument, e: Json, state: ViewState, urlFor: (assetId: string) => string | null): CSSProperties {
  const style = resolveStyle(doc, styleNameOf(e));
  if (!style) return {};
  const image = styleImage(doc, e, state);
  const url = image ? urlFor(image.asset) : null;
  if (image && url) {
    if (!image.slice) return { background: `url("${url}") 0 0 / 100% 100% no-repeat` };
    const [l, top, r, b] = image.slice;
    return { borderStyle: 'solid', borderColor: 'transparent', borderWidth: `${top}px ${r}px ${b}px ${l}px`, borderImage: `url("${url}") ${top} ${r} ${b} ${l} fill / ${top}px ${r}px ${b}px ${l}px stretch` };
  }
  const css: CSSProperties = { background: pick(style.fill, state) ?? themeColor(doc, 'panel'), borderRadius: radiusOf(style) };
  const border = pick(style.border, state);
  if (border) css.border = `${String(style.border_width ?? 0)}px solid ${border}`;
  return css;
}

/** Cor, contorno e sombra do texto do estilo. */
export function textCss(doc: LogicalDocument, styleName: string, state: ViewState): CSSProperties {
  const style = resolveStyle(doc, styleName);
  const css: CSSProperties = { color: pick(style?.text_color, state) ?? themeColor(doc, state === 'disabled' ? 'disabled' : 'text') };
  const outline = style?.outline as Json | undefined;
  if (outline?.size) Object.assign(css, { WebkitTextStroke: `${String(outline.size)}px ${String(outline.color ?? '#000000')}`, paintOrder: 'stroke fill' });
  const shadow = style?.shadow as Json | undefined;
  if (shadow) {
    const [x, y] = (shadow.offset ?? [2, 2]) as number[];
    css.textShadow = `${x}px ${y}px 0 ${String(shadow.color ?? '#00000099')}`;
  }
  return css;
}
