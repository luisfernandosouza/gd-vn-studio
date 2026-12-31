import type { LogicalDocument } from '../document';
import { activeSections } from '../gallery/model';
import { stripMarkup, tableMeasure, widestLine, wrapLines, type Measure } from './measure';
import { baseResolution, type Json } from './model';
import { fontOf, paddingOf, resolveStyle, styleNameOf, type FontRef } from './theme-style';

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
  /** Área visível, em pixels da resolução base. */
  width: number;
  height: number;
  base: [number, number];
  /** Canto da área base dentro da área visível: a base fica centrada (RT §1.1). */
  origin: [number, number];
}

/**
 * Área visível de uma janela na proporção `aspect`. É a conta do `stretch_aspect = expand` do runtime: a janela mais
 * larga que a base mostra mais dos lados, a mais alta mostra mais em cima e embaixo, e nada encolhe.
 */
export function frameFor(doc: LogicalDocument, aspect: AspectId): Frame {
  const base = baseResolution(doc);
  const ratio = aspectRatio(aspect);
  const wide = ratio >= base[0] / base[1];
  const width = wide ? Math.round(base[1] * ratio) : base[0];
  const height = wide ? base[1] : Math.round(base[0] / ratio);
  return { width, height, base, origin: [(width - base[0]) / 2, (height - base[1]) / 2] };
}

/** A área base sozinha: é onde as medidas do inspetor valem. */
export function baseFrame(doc: LogicalDocument): Frame {
  const base = baseResolution(doc);
  return { width: base[0], height: base[1], base, origin: [0, 0] };
}

export interface LayoutOptions {
  measure?: Measure;
  /** Texto do elemento no idioma da prévia; sem isto, o do arquivo. */
  text?: (e: Json, field: 'text' | 'label' | 'tooltip') => string;
  /** Textos do próprio runtime (`runtime/settings/…`) no idioma da prévia. */
  runtimeText?: (key: string, fallback: string) => string;
  /** Elemento fora da tela: não ocupa lugar no grupo, como um `visible_if` falso no jogo. */
  hidden?: (e: Json) => boolean;
}

export interface ScreenLayout {
  /** Retângulo de cada elemento na área visível, por id. */
  rects: Map<string, Rect>;
  /** Fonte do texto do elemento, já encolhida pelo `auto_shrink`. */
  fonts: Map<string, FontRef>;
}

type Size = [number, number];
/** Botão sem `size` ocupa até esta fração da base antes de o `auto_shrink` reduzir a fonte. */
const AUTO_SHRINK_WIDTH = 0.4;
/** Medidas dos controles do Godot que o tema não muda. */
const SEPARATION = 4;
const SWITCH: Size = [32, 16];
const ARROW: Size = [12, 12];
const CONTROL_GAP = 16;
const CONTROL_LABEL = 260;
const SLIDER: Size = [320, 16];
const SLOT: Size = [320, 228];
const SLOT_GAP = 16;
const GALLERY_CELL: Size = [240, 160];
const GALLERY_GAP = 12;
const LIST: Size = [900, 480];
/** Imagem cujo tamanho ainda não se conhece. */
export const UNKNOWN_IMAGE: Size = [320, 180];

const RESOLUTIONS = [[1280, 720], [1600, 900], [1920, 1080], [2560, 1440]];
const AUTONYMS: Record<string, string> = { en: 'English', 'pt-BR': 'Português (Brasil)', pt: 'Português', es: 'Español', fr: 'Français', it: 'Italiano', de: 'Deutsch', ja: '日本語', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', ko: '한국어', ru: 'Русский' };

/** Textos que um `select` mostra: os da tela ou os da própria configuração, como o runtime monta. */
export function selectTexts(doc: LogicalDocument, e: Json, runtimeText: LayoutOptions['runtimeText'] = (_, f) => f): string[] {
  if (Array.isArray(e.options)) return (e.options as Json[]).map((o) => String(o.text ?? ''));
  const settings = (doc.project.settings ?? {}) as Json;
  switch (e.bind) {
    case 'display_mode':
      return ['windowed', 'fullscreen', 'borderless'].map((m) => runtimeText(`runtime/settings/display_mode/${m}`, m[0]!.toUpperCase() + m.slice(1)));
    case 'resolution':
      return (((settings.display as Json | undefined)?.resolutions as number[][] | undefined) ?? RESOLUTIONS).map((r) => `${r[0]} × ${r[1]}`);
    case 'fps_limit_vn':
    case 'fps_limit_activity':
      return ['30', '60', '120', '144', runtimeText('runtime/settings/fps_unlimited', '∞')];
    case 'locale':
      return [...new Set([String(doc.project.default_locale ?? 'en'), ...Object.keys(doc.locales)])].map((l) => AUTONYMS[l] ?? l);
    default:
      return ['Off', 'On'];
  }
}

const childrenOf = (e: Json): Json[] => (Array.isArray(e.children) ? (e.children as Json[]) : []);

/** Quantos itens a galeria tem (o `gallery_grid` cresce com eles). */
function galleryCount(doc: LogicalDocument, source: string): number {
  if (source === 'endings') return ((doc.project.endings ?? []) as unknown[]).length;
  const types = source === 'music' ? ['audio_music'] : ['image', 'background'];
  return Object.values(doc.assets as Record<string, Json>).filter((a) => a.gallery === true && types.includes(String(a.type))).length;
}

/**
 * Organiza a tela como o runtime (`vn_ui_screen.gd` e `vn_ui_elements.gd`): elementos da raiz pela
 * `position`/`pivot`, filhos de grupo pelo `layout` dele, e tamanho do conteúdo quando não há `size`.
 * É uma função pura: miniatura, prévia, checagens e canvas podem chamá-la ao mesmo tempo.
 */
export function layoutOf(doc: LogicalDocument, screen: Json, frame: Frame, options: LayoutOptions = {}): ScreenLayout {
  const m = options.measure ?? tableMeasure;
  const raw = options.text ?? ((e: Json, field: string) => String(e[field] ?? ''));
  const rects = new Map<string, Rect>();
  const fonts = new Map<string, FontRef>();
  const sizes = new Map<Json, Size>();
  const shown = (list: Json[]): Json[] => (options.hidden ? list.filter((e) => !options.hidden!(e)) : list);

  /** Fonte do elemento depois do `auto_shrink` e a largura do texto; `clipped` = nem no menor tamanho cabe. */
  const fit = (e: Json, text: string, budget: number | null): { font: FontRef; width: number; clipped: boolean } => {
    const name = styleNameOf(e);
    const font = fontOf(doc, name);
    let size = font.size;
    let width = widestLine(text, font, m);
    if (budget !== null && resolveStyle(doc, name)?.auto_shrink === true && text !== '') {
      const floor = Math.max(8, Math.round(size * 0.5));
      while (size > floor && width > budget) {
        size -= 1;
        width = widestLine(text, { ...font, size }, m);
      }
    }
    const used = { ...font, size };
    fonts.set(String(e.id), used);
    return { font: used, width, clipped: budget !== null && resolveStyle(doc, name)?.auto_shrink === true && width > budget };
  };

  /** Botão do Godot: margens do estilo, texto e ícone. Serve também a `toggle` e `select`, que somam o símbolo deles. */
  const buttonSize = (e: Json, text: string, iconId: string | undefined, custom: Size | undefined): Size => {
    const style = resolveStyle(doc, styleNameOf(e));
    const pad = paddingOf(style);
    const place = style?.icon_position;
    const label = place === 'only' && iconId ? '' : text;
    // com `size`, o ícone encolhe para caber e não conta no tamanho mínimo
    const icon: Size = iconId && !custom ? (m.image(iconId) ?? [64, 64]) : [0, 0];
    const limit = custom ? custom[0] : frame.base[0] * AUTO_SHRINK_WIDTH;
    const { font, width: textW, clipped } = fit(e, label, limit - pad[0] - pad[2] - (place === 'left' || place === 'right' || place === undefined ? icon[0] : 0));
    const line = label ? m.lineHeight(font) * label.split('\n').length : 0;
    const top = place === 'top';
    const w = clipped ? limit - pad[0] - pad[2] : top ? Math.max(textW, icon[0]) : textW + icon[0] + (label && icon[0] ? SEPARATION : 0);
    return [w + pad[0] + pad[2], (top ? line + icon[1] : Math.max(line, icon[1])) + pad[1] + pad[3]];
  };

  /** Rótulo de slider e de seleção: uma coluna de ao menos 260 px antes do controle. */
  const labeled = (e: Json, control: Size): Size => {
    if (typeof e.label !== 'string') return control;
    const font = fontOf(doc, 'label');
    return [Math.max(CONTROL_LABEL, widestLine(stripMarkup(raw(e, 'label')), font, m)) + CONTROL_GAP + control[0], Math.max(m.lineHeight(font), control[1])];
  };

  const contentOf = (e: Json, custom: Size | undefined): Size => {
    switch (e.type) {
      case 'button': {
        const text = stripMarkup(raw(e, 'text'));
        const icon = typeof e.icon === 'string' && e.icon ? e.icon : undefined;
        return buttonSize(e, text === '' && !icon ? stripMarkup(raw(e, 'tooltip')) : text, icon, custom);
      }
      case 'label': {
        const text = stripMarkup(raw(e, 'text'));
        const { font, width } = fit(e, text, custom ? custom[0] : null);
        const lines = custom ? wrapLines(text, font, custom[0], m).length : text.split('\n').length;
        return [custom ? 0 : width, lines * m.lineHeight(font)];
      }
      case 'image':
        return custom ? [0, 0] : ((typeof e.asset === 'string' && e.asset ? m.image(e.asset) : null) ?? UNKNOWN_IMAGE);
      case 'slider':
        fonts.set(String(e.id), fontOf(doc, 'label'));
        return labeled(e, SLIDER);
      case 'toggle': {
        const text = stripMarkup(raw(e, 'label'));
        const pad = paddingOf(resolveStyle(doc, styleNameOf(e)));
        const [w, h] = buttonSize(e, text, undefined, custom);
        return [w + SWITCH[0] + (text ? SEPARATION : 0), Math.max(h, SWITCH[1] + pad[1] + pad[3])];
      }
      case 'select': {
        const widths = selectTexts(doc, e, options.runtimeText).map((text) => buttonSize(e, stripMarkup(text), undefined, undefined));
        const [w, h] = widths.reduce((a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1])], [0, 0] as Size);
        return labeled(e, [w + ARROW[0] + SEPARATION, h]);
      }
      case 'slot_grid': {
        fonts.set(String(e.id), fontOf(doc, styleNameOf(e)));
        const cols = Math.max(1, Number(e.columns ?? 3));
        const count = Math.min(cols * Number(e.rows ?? 2), 99);
        return gridOf(Array.from({ length: count }, () => SLOT), cols, SLOT_GAP).size;
      }
      case 'gallery_grid': {
        fonts.set(String(e.id), fontOf(doc, styleNameOf(e)));
        const cols = Math.max(1, Number(e.columns ?? 4));
        // galeria ainda vazia: o editor mostra uma linha, para a grade ter onde ser vista e movida
        const count = activeSections(doc).includes(String(e.source ?? 'images') as never) ? Math.max(cols, galleryCount(doc, String(e.source ?? 'images'))) : cols;
        return gridOf(Array.from({ length: count }, () => GALLERY_CELL), cols, GALLERY_GAP).size;
      }
      case 'backlog_list':
      case 'records_list':
      case 'licenses_list':
        fonts.set(String(e.id), fontOf(doc, 'label'));
        return custom ? [0, 0] : LIST;
      case 'container':
        return containerSize(e);
      default:
        return [0, 0];
    }
  };

  /** Tamanho mínimo do nó, como o `get_combined_minimum_size` do Godot: `size` nunca corta o conteúdo. */
  const sizeOf = (e: Json): Size => {
    let s = sizes.get(e);
    if (!s) {
      const custom = Array.isArray(e.size) ? ([Number((e.size as number[])[0]), Number((e.size as number[])[1])] as Size) : undefined;
      const content = contentOf(e, custom);
      s = custom ? [Math.max(custom[0], content[0]), Math.max(custom[1], content[1])] : content;
      sizes.set(e, s);
    }
    return s;
  };

  const containerSize = (e: Json): Size => {
    const kids = shown(childrenOf(e)).map(sizeOf);
    const gap = Math.trunc(Number(e.spacing ?? 8));
    if (!kids.length) return [0, 0];
    if (e.layout === 'row') return [kids.reduce((s, k) => s + k[0], 0) + gap * (kids.length - 1), Math.max(...kids.map((k) => k[1]))];
    if (e.layout === 'grid') return gridOf(kids, Math.max(1, Number(e.columns ?? 2)), gap).size;
    return [Math.max(...kids.map((k) => k[0])), kids.reduce((s, k) => s + k[1], 0) + gap * (kids.length - 1)];
  };

  const flow = (container: Json, rect: Rect): void => {
    const kids = shown(childrenOf(container));
    const gap = Math.trunc(Number(container.spacing ?? 8));
    const put = (e: Json, r: Rect): void => {
      rects.set(String(e.id), r);
      if (e.type === 'container') flow(e, r);
    };
    if (container.layout === 'grid') {
      const grid = gridOf(kids.map(sizeOf), Math.max(1, Number(container.columns ?? 2)), gap);
      kids.forEach((e, i) => put(e, { ...grid.cells[i]!, x: rect.x + grid.cells[i]!.x, y: rect.y + grid.cells[i]!.y }));
      return;
    }
    let at = 0;
    for (const e of kids) {
      const [w, h] = sizeOf(e);
      // o Godot estica cada filho no sentido que a lista não empilha
      if (container.layout === 'row') {
        put(e, { x: rect.x + at, y: rect.y, w, h: rect.h });
        at += w + gap;
      } else {
        put(e, { x: rect.x, y: rect.y + at, w: rect.w, h });
        at += h + gap;
      }
    }
  };

  const layers = setLayersOf(doc, screen);
  for (const e of shown((screen.elements ?? []) as Json[])) {
    const over = e.type === 'hotspot' ? layers.find((l) => l.id === (e.area as Json | undefined)?.layer) : undefined;
    const rect = e.type === 'layer' ? layerRect(e, frame, m) : over ? layerRect(over, frame, m) : e.type === 'hotspot' ? (hotspotRect(e, frame) ?? placeRect(e, [160, 64], frame)) : placeRect(e, sizeOf(e), frame);
    rects.set(String(e.id), rect);
    if (e.type === 'container') flow(e, rect);
  }
  return { rects, fonts };
}

export const layoutScreen = (doc: LogicalDocument, screen: Json, frame: Frame, options?: LayoutOptions): Map<string, Rect> => layoutOf(doc, screen, frame, options).rects;

/** Grade do Godot: cada coluna tem a largura do item mais largo e cada linha, a altura do mais alto. */
function gridOf(kids: Size[], columns: number, gap: number): { size: Size; cells: Rect[] } {
  const cols: number[] = [];
  const rows: number[] = [];
  kids.forEach(([w, h], i) => {
    const c = i % columns;
    const r = Math.floor(i / columns);
    cols[c] = Math.max(cols[c] ?? 0, w);
    rows[r] = Math.max(rows[r] ?? 0, h);
  });
  const start = (list: number[], n: number): number => list.slice(0, n).reduce((s, v) => s + v + gap, 0);
  const cells = kids.map((_, i) => {
    const c = i % columns;
    const r = Math.floor(i / columns);
    return { x: start(cols, c), y: start(rows, r), w: cols[c]!, h: rows[r]! };
  });
  return { size: [Math.max(0, start(cols, cols.length) - gap), Math.max(0, start(rows, rows.length) - gap)], cells };
}

/** Camadas que uma área clicável da tela pode seguir: as do cenário dela ou, ao editar um cenário, as próprias. */
const setLayersOf = (doc: LogicalDocument, screen: Json): Json[] => [
  ...((screen.elements ?? []) as Json[]).filter((e) => e.type === 'layer'),
  ...(typeof screen.set === 'string' ? ((doc.sets[screen.set]?.layers ?? []) as Json[]) : []),
];

/**
 * Lugar de uma camada de cenário, como `vn_set_view.gd`: sem `position` ela cobre a janela com a sobra do parallax; com
 * ela, fica no tamanho da imagem vezes `scale`.
 */
export function layerRect(layer: Json, frame: Frame, m: Measure, asset = String(layer.asset ?? '')): Rect {
  if (!Array.isArray(layer.position)) {
    const margin = Number(layer.parallax ?? 0);
    const x = -margin * frame.base[0];
    const y = -margin * frame.base[1];
    return { x, y, w: frame.width - 2 * x, h: frame.height - 2 * y };
  }
  const scale = Number(layer.scale ?? 1);
  const [w, h] = (m.image(asset) ?? UNKNOWN_IMAGE).map((v) => v * scale) as Size;
  return placeRect({ position: layer.position, pivot: layer.pivot }, [w, h], frame);
}

const pairOf = (v: unknown, fallback: Size): Size => (Array.isArray(v) ? [Number(v[0]), Number(v[1])] : fallback);

/** Retângulo de um elemento da raiz: `position` marca o ponto `pivot` dele. */
export function placeRect(e: Json, [w, h]: Size, frame: Frame): Rect {
  const pos = pairOf(e.position, [0.5, 0.5]);
  const pivot = pairOf(e.pivot, [0.5, 0.5]);
  const custom = pairOf(e.size, [w, h]);
  const at = (i: 0 | 1, view: number): number => {
    if (e.anchor !== 'edge') return frame.origin[i] + pos[i] * frame.base[i];
    return pos[i] <= 0.5 ? pos[i] * frame.base[i] : view - (1 - pos[i]) * frame.base[i];
  };
  return { x: at(0, frame.width) - pivot[0] * custom[0], y: at(1, frame.height) - pivot[1] * custom[1], w, h };
}

/** `position` que põe o elemento com o canto em `x`, `y` da área visível (o contrário de `placeRect`). */
export function positionFor(e: Json, rect: Rect, frame: Frame): Size {
  const pivot = pairOf(e.pivot, [0.5, 0.5]);
  const custom = pairOf(e.size, [rect.w, rect.h]);
  const back = (i: 0 | 1, p: number, view: number): number => {
    if (e.anchor !== 'edge') return (p - frame.origin[i]) / frame.base[i];
    return p <= view / 2 ? Math.min(0.5, p / frame.base[i]) : Math.max(0.5001, 1 - (view - p) / frame.base[i]);
  };
  return [back(0, rect.x + pivot[0] * custom[0], frame.width), back(1, rect.y + pivot[1] * custom[1], frame.height)];
}

/** Retângulo (ou caixa dos pontos) de um hotspot de tela; `layer` e `character` não têm retângulo próprio. */
export function hotspotRect(e: Json, frame: Frame): Rect | null {
  const area = e.area as Json | undefined;
  const box = (x: number, y: number, w: number, h: number): Rect => ({ x: frame.origin[0] + x * frame.base[0], y: frame.origin[1] + y * frame.base[1], w: w * frame.base[0], h: h * frame.base[1] });
  if (Array.isArray(area?.rect)) {
    const [x, y, w, h] = area.rect as number[];
    return box(x ?? 0, y ?? 0, w ?? 0, h ?? 0);
  }
  if (Array.isArray(area?.polygon)) {
    const pts = area.polygon as Size[];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return box(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
  }
  return null;
}
