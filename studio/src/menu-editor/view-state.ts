import type { CSSProperties } from 'react';
import type { LogicalDocument } from '../document';
import { resolveStyle } from './checks';
import type { Json } from './model';

export type ViewState = 'normal' | 'hover' | 'pressed' | 'disabled' | 'focus';
export const VIEW_STATES: { id: ViewState; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'hover', label: 'Hover' },
  { id: 'pressed', label: 'Pressionado' },
  { id: 'disabled', label: 'Desabilitado' },
  { id: 'focus', label: 'Foco' },
];

const DEFAULT_STYLE: Record<string, string> = { button: 'button', label: 'label', slider: 'slider', toggle: 'toggle', select: 'select' };

/** CSS que imita o estilo do tema no estado escolhido (formas e cores; imagens aparecem como moldura tracejada). */
export function styleCss(doc: LogicalDocument, element: Json, state: ViewState): CSSProperties {
  const name = (element.style as string | undefined) ?? DEFAULT_STYLE[String(element.type)];
  const style = name ? resolveStyle(doc, name) : null;
  if (!style) return {};
  const pick = (v: unknown): string | undefined => {
    const m = (v ?? {}) as Record<string, string>;
    return m[state] ?? m.normal;
  };
  const css: CSSProperties = {};
  const fill = pick(style.fill);
  const border = pick(style.border);
  const text = pick(style.text_color);
  if (fill) css.background = fill;
  if (border) css.border = `${String(style.border_width ?? 1)}px solid ${border}`;
  if (text) css.color = text;
  if (style.shape === 'pill') css.borderRadius = 9999;
  else if (style.shape === 'circle') css.borderRadius = '50%';
  else if (style.shape === 'rounded') css.borderRadius = Number(style.radius ?? 8);
  const image = style.image as Record<string, string> | undefined;
  if (image?.normal) {
    css.border = '2px dashed currentColor';
    css.background = 'rgba(255,255,255,0.12)';
  }
  if (state === 'disabled') css.opacity = 0.6;
  return css;
}

