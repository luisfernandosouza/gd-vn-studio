import type { LogicalDocument } from '../document';
import classicTheme from '../../../docs/specs/presets/classic/theme.json';
import { compose, contrastRatio, MIN_CONTRAST, parseColor, type Rgba } from '../settings/contrast';
import { ASPECTS, frameFor, layoutScreen, SAFE_AREA, type AspectId, type Rect } from './layout';
import { INTERACTIVE_TYPES, walkElements, type Json } from './model';

/**
 * Checagens do Menu Editor (UI Spec §9): contraste, elementos fora da tela em alguma proporção,
 * elementos sem nome para teclado (U008) e foco inalcançável. Nenhuma bloqueia salvar ou exportar.
 */
export type CheckCode = 'contrast' | 'off_screen' | 'no_label' | 'focus_unreachable' | 'safe_area';

export interface MenuCheck {
  code: CheckCode;
  level: 'warning' | 'info';
  screenId: string;
  elementId: string;
  message: string;
}

const STATES = ['normal', 'hover', 'pressed', 'focus', 'selected'] as const;

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
function deepMerge(a: Dict, b: Dict): Dict {
  const out: Dict = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}

/** Estilo com `extends` resolvido; o tema do projeto vence o do preset em cada chave (UI Spec §2.1). */
export function resolveStyle(doc: LogicalDocument, name: string): Json | null {
  const styles = deepMerge(((classicTheme as Dict).styles ?? {}) as Dict, ((doc.theme.styles ?? {}) as Dict)) as Record<string, Json>;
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

const DEFAULT_STYLE: Record<string, string> = { button: 'button', slider: 'slider', toggle: 'toggle', select: 'select', hotspot: 'hotspot', label: 'label' };

function worstContrast(text: Rgba, fill: Rgba): number {
  const black: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const white: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  return Math.min(
    ...[black, white].map((back) => {
      const bg = compose(fill, back);
      return contrastRatio(compose(text, bg), bg);
    }),
  );
}

/** Contraste do texto do estilo sobre o preenchimento, por estado. Estilos com imagem não entram (a arte é do autor). */
export function styleContrast(doc: LogicalDocument, styleName: string): { state: string; ratio: number }[] {
  const style = resolveStyle(doc, styleName);
  if (!style) return [];
  const image = style.image as Dict | undefined;
  if (image && Object.keys(image).length) return [];
  const text = (style.text_color ?? {}) as Dict;
  const fill = (style.fill ?? {}) as Dict;
  const out: { state: string; ratio: number }[] = [];
  for (const state of STATES) {
    const fg = parseColor((text[state] ?? text.normal) as string | undefined);
    const bg = parseColor((fill[state] ?? fill.normal) as string | undefined);
    if (fg && bg) out.push({ state, ratio: worstContrast(fg, bg) });
  }
  return out;
}

const hasName = (e: Json): boolean => {
  const t = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  if (e.type === 'button') return t(e.text) || t(e.tooltip);
  return t(e.label) || t(e.text) || t(e.tooltip);
};

export type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: Dir[] = ['up', 'down', 'left', 'right'];
const center = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];

/** Vizinho de foco por posição (o que o runtime calcula quando `focus` está ausente). */
function neighbor(from: Rect, dir: Dir, others: Map<string, Rect>, self: string): string | null {
  const [fx, fy] = center(from);
  let best: string | null = null;
  let bestScore = Infinity;
  for (const [id, r] of others) {
    if (id === self) continue;
    const [x, y] = center(r);
    const dx = x - fx;
    const dy = y - fy;
    const primary = dir === 'down' ? dy : dir === 'up' ? -dy : dir === 'right' ? dx : -dx;
    const secondary = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    if (primary <= 0 || secondary > primary * 2 + 1) continue;
    const score = primary + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      best = id;
    }
  }
  return best;
}

interface FocusMap {
  focusables: Map<string, { rect: Rect; element: Json }>;
  rects: Map<string, Rect>;
  start: string | null;
}

function focusMap(doc: LogicalDocument, screen: Json, aspect: AspectId): FocusMap {
  const rects = layoutScreen(screen, frameFor(doc, aspect));
  const focusables = new Map<string, { rect: Rect; element: Json }>();
  walkElements(screen, ({ element }) => {
    const rect = rects.get(String(element.id));
    if (rect && INTERACTIVE_TYPES.includes(String(element.type))) focusables.set(String(element.id), { rect, element });
  });
  const first = [...focusables.keys()][0] ?? null;
  const start = typeof screen.focus_start === 'string' && focusables.has(screen.focus_start) ? screen.focus_start : first;
  return { focusables, rects: new Map([...focusables].map(([id, f]) => [id, f.rect])), start };
}

/** Elemento que recebe o foco ao apertar uma seta em `from` (`focus` do elemento, senão pela posição). */
export function nextFocus(doc: LogicalDocument, screen: Json, from: string, dir: Dir, aspect: AspectId = '16:9'): string | null {
  const m = focusMap(doc, screen, aspect);
  const f = m.focusables.get(from);
  if (!f) return null;
  const explicit = ((f.element.focus ?? {}) as Record<string, string>)[dir];
  if (explicit) return m.focusables.has(explicit) ? explicit : null;
  return neighbor(f.rect, dir, m.rects, from);
}

export const initialFocus = (doc: LogicalDocument, screen: Json, aspect: AspectId = '16:9'): string | null => focusMap(doc, screen, aspect).start;

/** Ids dos elementos que o foco de teclado/gamepad nunca alcança a partir de `focus_start` (ou do primeiro). */
export function unreachableFocus(doc: LogicalDocument, screen: Json, aspect: AspectId = '16:9'): string[] {
  const m = focusMap(doc, screen, aspect);
  if (m.focusables.size < 2 || !m.start) return [];
  const seen = new Set([m.start]);
  const queue = [m.start];
  while (queue.length) {
    const id = queue.shift()!;
    for (const dir of DIRS) {
      const next = nextFocus(doc, screen, id, dir, aspect);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...m.focusables.keys()].filter((id) => !seen.has(id));
}

const outside = (r: Rect, w: number, h: number, margin = 0): boolean => r.x < margin - 0.5 || r.y < margin - 0.5 || r.x + r.w > w - margin + 0.5 || r.y + r.h > h - margin + 0.5;

/** Todas as checagens de uma tela. */
export function checkScreen(doc: LogicalDocument, screen: Json): MenuCheck[] {
  const screenId = String(screen.id);
  const out: MenuCheck[] = [];
  const add = (code: CheckCode, level: MenuCheck['level'], elementId: string, message: string) => out.push({ code, level, screenId, elementId, message });

  walkElements(screen, ({ element: e }) => {
    const id = String(e.id);
    const type = String(e.type);
    if (INTERACTIVE_TYPES.includes(type) && !hasName(e)) add('no_label', 'warning', id, `${id} não tem texto nem dica: o teclado e os leitores de tela não sabem dizer o que ele faz.`);
    const styleName = (e.style as string | undefined) ?? DEFAULT_STYLE[type];
    if (styleName && (type === 'button' || type === 'label') && !(type === 'button' && !e.text && e.icon)) {
      const bad = styleContrast(doc, styleName).filter((c) => c.ratio < MIN_CONTRAST);
      if (bad.length) add('contrast', 'warning', id, `Texto de ${id} (estilo ${styleName}) com contraste ${Math.min(...bad.map((b) => b.ratio)).toFixed(1)}:1 no estado ${bad.map((b) => b.state).join(', ')}; o mínimo é ${MIN_CONTRAST}:1.`);
    }
  });

  const sizeOutside = new Map<string, string[]>();
  const safeOutside = new Map<string, boolean>();
  for (const a of ASPECTS) {
    const frame = frameFor(doc, a.id);
    const rects = layoutScreen(screen, frame);
    walkElements(screen, ({ element: e }) => {
      const id = String(e.id);
      const r = rects.get(id);
      if (!r || (e.type === 'image' && !e.size)) return;
      if (outside(r, frame.width, frame.height)) sizeOutside.set(id, [...(sizeOutside.get(id) ?? []), a.label]);
      else if (INTERACTIVE_TYPES.includes(String(e.type)) && e.anchor !== 'edge' && outside(r, frame.width, frame.height, Math.min(frame.width, frame.height) * SAFE_AREA)) safeOutside.set(id, true);
    });
  }
  for (const [id, aspects] of sizeOutside) add('off_screen', 'warning', id, `${id} sai da tela em ${aspects.join(', ')}.`);
  for (const id of safeOutside.keys()) if (!sizeOutside.has(id)) add('safe_area', 'info', id, `${id} fica fora da área segura (${Math.round(SAFE_AREA * 100)}% da borda).`);

  for (const id of new Set(ASPECTS.flatMap((a) => unreachableFocus(doc, screen, a.id)))) add('focus_unreachable', 'warning', id, `O foco por teclado ou gamepad não chega em ${id}. Aproxime-o dos outros ou ligue-o em “Vizinhos de foco”.`);
  return out;
}
