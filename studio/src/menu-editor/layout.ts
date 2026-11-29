import type { LogicalDocument } from '../document';
import { baseResolution, type Json } from './model';

/** Proporções de prévia do canvas (UI Spec §9). */
export const ASPECTS = [
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '16:10', label: '16:10', ratio: 16 / 10 },
  { id: '21:9', label: '21:9', ratio: 21 / 9 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: 'portrait', label: 'Retrato', ratio: 9 / 16 },
] as const;
export type AspectId = (typeof ASPECTS)[number]['id'];
export const aspectRatio = (id: AspectId): number => ASPECTS.find((a) => a.id === id)?.ratio ?? 16 / 9;

/** Margem da área segura, em fração de cada lado (TVs e telas com cantos arredondados). */
export const SAFE_AREA = 0.05;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Frame {
  /** Tamanho do canvas na unidade da resolução base (altura = a da resolução). */
  width: number;
  height: number;
  /** Escala dos elementos `stretch`: acompanha a menor dimensão. */
  scale: number;
  base: [number, number];
}

export function frameFor(doc: LogicalDocument, aspect: AspectId): Frame {
  const base = baseResolution(doc);
  const height = base[1];
  const width = Math.round(height * aspectRatio(aspect));
  return { width, height, scale: Math.min(width / base[0], height / base[1], 1), base };
}

const FONT_SIZE = 30;
const PAD_X = 48;
const PAD_Y = 20;

/** Tamanho de conteúdo estimado (px da base) de um elemento sem `size`. */
export function contentSize(e: Json): [number, number] {
  const size = e.size as [number, number] | undefined;
  if (size) return [size[0], size[1]];
  const text = typeof e.text === 'string' ? e.text : typeof e.label === 'string' ? e.label : '';
  switch (e.type) {
    case 'button':
      return [Math.max(120, Math.round(text.length * FONT_SIZE * 0.55) + PAD_X), FONT_SIZE + PAD_Y * 2];
    case 'label':
      return [Math.max(40, Math.round(text.length * FONT_SIZE * 0.55)), FONT_SIZE + 8];
    case 'image':
      return [320, 180];
    case 'slider':
      return [360, 40];
    case 'toggle':
      return [120, 40];
    case 'select':
      return [320, 56];
    case 'slot_grid':
    case 'gallery_grid':
    case 'backlog_list':
    case 'records_list':
    case 'licenses_list':
      return [960, 540];
    default:
      return [160, 64];
  }
}

function containerContent(e: Json): [number, number] {
  const kids = ((e.children ?? []) as Json[]).map((c) => (c.type === 'container' ? sizeOf(c) : contentSize(c)));
  const spacing = Number(e.spacing ?? 0);
  if (!kids.length) return [0, 0];
  if (e.layout === 'row') return [kids.reduce((s, k) => s + k[0], 0) + spacing * (kids.length - 1), Math.max(...kids.map((k) => k[1]))];
  if (e.layout === 'grid') {
    const cols = Math.max(1, Number(e.columns ?? 2));
    const rows = Math.ceil(kids.length / cols);
    const cw = Math.max(...kids.map((k) => k[0]));
    const ch = Math.max(...kids.map((k) => k[1]));
    return [cols * cw + spacing * (cols - 1), rows * ch + spacing * (rows - 1)];
  }
  return [Math.max(...kids.map((k) => k[0])), kids.reduce((s, k) => s + k[1], 0) + spacing * (kids.length - 1)];
}

const sizeOf = (e: Json): [number, number] => ((e.size as [number, number] | undefined) ?? (e.type === 'container' ? containerContent(e) : contentSize(e)));

/**
 * Retângulo de cada elemento no canvas (px da unidade base), por id. Elementos da raiz usam
 * `position`/`pivot`; os filhos de um container seguem o `layout` dele. `stretch` escala com a tela;
 * `edge` mantém o tamanho e a distância até a borda mais próxima (HUD em telas largas).
 */
export function layoutScreen(screen: Json, frame: Frame): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const place = (e: Json): Rect => {
    const [cw, ch] = sizeOf(e);
    const k = e.anchor === 'edge' ? 1 : frame.scale;
    const w = cw * k;
    const h = ch * k;
    const pos = (e.position as [number, number] | undefined) ?? [0.5, 0.5];
    const pivot = (e.pivot as [number, number] | undefined) ?? [0.5, 0.5];
    let px = pos[0] * frame.width;
    let py = pos[1] * frame.height;
    if (e.anchor === 'edge') {
      const bx = pos[0] * frame.base[0];
      const by = pos[1] * frame.base[1];
      px = bx <= frame.base[0] / 2 ? bx : frame.width - (frame.base[0] - bx);
      py = by <= frame.base[1] / 2 ? by : frame.height - (frame.base[1] - by);
    }
    return { x: px - pivot[0] * w, y: py - pivot[1] * h, w, h };
  };
  const flow = (container: Json, rect: Rect): void => {
    const kids = (container.children ?? []) as Json[];
    const spacing = Number(container.spacing ?? 0) * frame.scale;
    let cx = rect.x;
    let cy = rect.y;
    const cols = Math.max(1, Number(container.columns ?? 2));
    const cellW = Math.max(0, ...kids.map((c) => sizeOf(c)[0])) * frame.scale;
    const cellH = Math.max(0, ...kids.map((c) => sizeOf(c)[1])) * frame.scale;
    kids.forEach((c, i) => {
      const [sw, sh] = sizeOf(c);
      const w = sw * frame.scale;
      const h = sh * frame.scale;
      let r: Rect;
      if (container.layout === 'row') {
        r = { x: cx, y: rect.y + (rect.h - h) / 2, w, h };
        cx += w + spacing;
      } else if (container.layout === 'grid') {
        r = { x: rect.x + (i % cols) * (cellW + spacing), y: rect.y + Math.floor(i / cols) * (cellH + spacing), w, h };
      } else {
        r = { x: rect.x + (rect.w - w) / 2, y: cy, w, h };
        cy += h + spacing;
      }
      out.set(String(c.id), r);
      if (c.type === 'container') flow(c, r);
    });
  };
  for (const e of (screen.elements ?? []) as Json[]) {
    let r: Rect;
    if (e.type === 'hotspot') r = hotspotRect(e, frame) ?? place(e);
    else r = place(e);
    out.set(String(e.id), r);
    if (e.type === 'container') flow(e, r);
  }
  return out;
}

/** Retângulo (ou caixa dos pontos) de um hotspot de tela; `layer` e `character` não têm retângulo próprio. */
function hotspotRect(e: Json, frame: Frame): Rect | null {
  const area = e.area as Json | undefined;
  if (Array.isArray(area?.rect)) {
    const [x, y, w, h] = area.rect as number[];
    return { x: (x ?? 0) * frame.width, y: (y ?? 0) * frame.height, w: (w ?? 0) * frame.width, h: (h ?? 0) * frame.height };
  }
  if (Array.isArray(area?.polygon)) {
    const pts = area.polygon as [number, number][];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { x: Math.min(...xs) * frame.width, y: Math.min(...ys) * frame.height, w: (Math.max(...xs) - Math.min(...xs)) * frame.width, h: (Math.max(...ys) - Math.min(...ys)) * frame.height };
  }
  return null;
}

/** Fração (0–1) do canvas para um ponto em px. */
export const toFraction = (value: number, total: number): number => (total > 0 ? value / total : 0);
