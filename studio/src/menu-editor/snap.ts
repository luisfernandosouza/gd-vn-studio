import type { Frame, Rect } from './layout';
import { SAFE_AREA } from './layout';

/** Encaixe da área de edição (UI Spec §9), em pixels da resolução base. */
export const GRID_STEP = 8;

/** Linha em que algo encaixa: `x` é vertical, `y` é horizontal. */
export interface Guide {
  axis: 'x' | 'y';
  at: number;
}

export interface SnapOptions {
  /** Linhas de encaixe por eixo; vazias desligam o alinhamento. */
  lines: { x: readonly number[]; y: readonly number[] };
  /** Distância que encaixa, em pixels da base (constante na janela, então muda com o zoom). */
  distance: number;
  grid: boolean;
}

export const NO_SNAP: SnapOptions = { lines: { x: [], y: [] }, distance: 0, grid: false };

/** Bordas e centros da tela e dos outros itens, mais a área segura quando ela está à vista. */
export function snapLines(frame: Frame, others: Iterable<Rect>, safeArea: boolean): { x: number[]; y: number[] } {
  const x = [0, frame.width / 2, frame.width];
  const y = [0, frame.height / 2, frame.height];
  if (safeArea) {
    x.push(frame.width * SAFE_AREA, frame.width * (1 - SAFE_AREA));
    y.push(frame.height * SAFE_AREA, frame.height * (1 - SAFE_AREA));
  }
  for (const r of others) {
    x.push(r.x, r.x + r.w / 2, r.x + r.w);
    y.push(r.y, r.y + r.h / 2, r.y + r.h);
  }
  return { x, y };
}

/** Quanto mover para um dos `points` cair na linha mais próxima; `null` se nenhuma está perto. */
function toLine(points: readonly number[], lines: readonly number[], distance: number): { delta: number; at: number } | null {
  let best: { delta: number; at: number } | null = null;
  for (const p of points)
    for (const at of lines) {
      const delta = at - p;
      if (Math.abs(delta) <= distance && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, at };
    }
  return best;
}

const axes = [
  { axis: 'x', size: 'w' },
  { axis: 'y', size: 'h' },
] as const;

/** Encaixa um retângulo que está sendo movido: pelas bordas e pelo centro, senão pelo canto na grade. */
export function snapMove(rect: Rect, options: SnapOptions): { rect: Rect; guides: Guide[] } {
  const out = { ...rect };
  const guides: Guide[] = [];
  for (const { axis, size } of axes) {
    const from = rect[axis];
    const hit = toLine([from, from + rect[size] / 2, from + rect[size]], options.lines[axis], options.distance);
    if (hit) {
      out[axis] = from + hit.delta;
      guides.push({ axis, at: hit.at });
    } else if (options.grid) out[axis] = Math.round(from / GRID_STEP) * GRID_STEP;
  }
  return { rect: out, guides };
}

/** Alça de redimensionar: que lado ela puxa em cada eixo (−1 = esquerda ou cima, 1 = direita ou baixo). */
export interface Handle {
  id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}
export const HANDLES: readonly Handle[] = [
  { id: 'nw', x: -1, y: -1 },
  { id: 'n', x: 0, y: -1 },
  { id: 'ne', x: 1, y: -1 },
  { id: 'e', x: 1, y: 0 },
  { id: 'se', x: 1, y: 1 },
  { id: 's', x: 0, y: 1 },
  { id: 'sw', x: -1, y: 1 },
  { id: 'w', x: -1, y: 0 },
];

export interface ResizeOptions extends SnapOptions {
  /** Menor tamanho possível: o jogo não corta o conteúdo. */
  min: [number, number];
  /** Mantém a proporção de antes (só nos cantos). */
  keepRatio: boolean;
}

/** Retângulo depois de puxar a alça por `dx`, `dy`; o lado oposto fica parado. */
export function resizeRect(start: Rect, handle: Handle, dx: number, dy: number, options: ResizeOptions): { rect: Rect; guides: Guide[] } {
  const out = { ...start };
  const guides: Guide[] = [];
  const moved = { x: dx, y: dy };
  const min = { x: options.min[0], y: options.min[1] };
  for (const { axis, size } of axes) {
    const side = handle[axis];
    if (side === 0) continue;
    const fixed = side === 1 ? start[axis] : start[axis] + start[size];
    let edge = (side === 1 ? start[axis] + start[size] : start[axis]) + moved[axis];
    const hit = toLine([edge], options.lines[axis], options.distance);
    if (hit) edge = hit.at;
    else if (options.grid) edge = Math.round(edge / GRID_STEP) * GRID_STEP;
    const length = Math.max(min[axis], (edge - fixed) * side);
    if (hit && Math.abs(fixed + side * length - hit.at) < 0.01) guides.push({ axis, at: hit.at });
    out[size] = length;
    out[axis] = side === 1 ? fixed : fixed - length;
  }
  if (options.keepRatio && handle.x !== 0 && handle.y !== 0 && start.w > 0 && start.h > 0) {
    const scale = Math.max(out.w / start.w, out.h / start.h, min.x / start.w, min.y / start.h);
    out.w = start.w * scale;
    out.h = start.h * scale;
    out.x = handle.x === 1 ? start.x : start.x + start.w - out.w;
    out.y = handle.y === 1 ? start.y : start.y + start.h - out.h;
    return { rect: out, guides: guides.filter((g) => onEdge(out, g)) };
  }
  return { rect: out, guides };
}

const onEdge = (r: Rect, g: Guide): boolean => (g.axis === 'x' ? [r.x, r.x + r.w] : [r.y, r.y + r.h]).some((v) => Math.abs(v - g.at) < 0.01);

export function unionRect(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export const inside = (r: Rect, x: number, y: number): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
export const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
