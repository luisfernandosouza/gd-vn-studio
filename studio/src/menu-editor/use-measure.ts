import { useMemo, useSyncExternalStore } from 'react';
import type { LogicalDocument } from '../document';
import { useMedia, type MediaService } from '../media';
import { assetsOf } from '../assets/model';
import { tableMeasure, type Measure } from './measure';

/**
 * Medidas de verdade para o canvas: o tamanho das imagens do projeto e o dos textos com as fontes dele. Os
 * arquivos carregam uma vez por URL; quando um termina, quem usa `useMeasure` redesenha.
 */
const images = new Map<string, [number, number] | 'loading' | 'error'>();
interface LoadedFont {
  family: string;
  /** Fração do tamanho da fonte. */
  ascent: number;
  descent: number;
}
const fontFiles = new Map<string, LoadedFont | 'loading' | 'error'>();
const widths = new Map<string, number>();
const WIDTHS_LIMIT = 5000;

let version = 0;
const listeners = new Set<() => void>();
const changed = (): void => {
  version += 1;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function loadImage(url: string): void {
  images.set(url, 'loading');
  const img = new Image();
  img.onload = () => {
    images.set(url, img.naturalWidth > 0 ? [img.naturalWidth, img.naturalHeight] : 'error');
    changed();
  };
  img.onerror = () => {
    images.set(url, 'error');
  };
  img.src = url;
}

let pen: CanvasRenderingContext2D | null = null;
const penWith = (family: string, size: number): CanvasRenderingContext2D | null => {
  pen ??= document.createElement('canvas').getContext('2d');
  if (pen) pen.font = `${size}px "${family}"`;
  return pen;
};

async function loadFont(key: string, path: string, url: string, media: MediaService): Promise<void> {
  fontFiles.set(key, 'loading');
  try {
    // pelos bytes: a política de segurança do app não deixa a folha de estilo buscar fontes no protocolo do projeto
    const bytes = (await media.bytesFor?.(path)) ?? new Uint8Array(await (await fetch(url)).arrayBuffer());
    const family = `vn-font-${fontFiles.size}-${key.replace(/[^a-zA-Z0-9]+/g, '-')}`;
    const face = new FontFace(family, bytes as BufferSource);
    await face.load();
    document.fonts.add(face);
    const m = penWith(family, 1000)?.measureText('Hg');
    if (!m) throw new Error('sem canvas');
    fontFiles.set(key, { family, ascent: m.fontBoundingBoxAscent / 1000, descent: m.fontBoundingBoxDescent / 1000 });
    changed();
  } catch {
    fontFiles.set(key, 'error');
  }
}

export interface CanvasMeasure extends Measure {
  /** `font-family` do CSS para o asset de fonte. */
  family: (assetId: string) => string;
}

/** Fonte de reserva no CSS: a do preset, se o sistema a tiver. */
const FALLBACK_FAMILY = "'Noto Sans', system-ui, sans-serif";

export function useMeasure(doc: LogicalDocument | undefined): CanvasMeasure {
  const media = useMedia();
  const seen = useSyncExternalStore(subscribe, () => version);
  const assets = doc ? assetsOf(doc) : null;
  return useMemo(() => {
    const font = (id: string): LoadedFont | null => {
      const path = assets?.[id]?.path;
      const url = path ? media?.urlFor(path) : null;
      if (!path || !url || typeof FontFace === 'undefined') return null;
      const known = fontFiles.get(url);
      if (known === undefined) void loadFont(url, path, url, media!);
      return typeof known === 'object' ? known : null;
    };
    return {
      image: (id) => {
        const path = assets?.[id]?.path;
        const url = path ? media?.urlFor(path) : null;
        if (!url) return null;
        const known = images.get(url);
        if (known === undefined) loadImage(url);
        return Array.isArray(known) ? known : null;
      },
      textWidth: (text, ref) => {
        const f = font(ref.asset);
        if (!f) return tableMeasure.textWidth(text, ref);
        const key = `${f.family}|${ref.size}|${text}`;
        let w = widths.get(key);
        if (w === undefined) {
          w = Math.ceil((penWith(f.family, ref.size)?.measureText(text).width ?? 0) - 0.01);
          if (widths.size >= WIDTHS_LIMIT) widths.clear();
          widths.set(key, w);
        }
        return w;
      },
      lineHeight: (ref) => {
        const f = font(ref.asset);
        return f ? Math.ceil(f.ascent * ref.size - 0.001) + Math.ceil(f.descent * ref.size - 0.001) : tableMeasure.lineHeight(ref);
      },
      family: (id) => {
        const f = font(id);
        return f ? `"${f.family}", ${FALLBACK_FAMILY}` : FALLBACK_FAMILY;
      },
    };
    // `seen` muda quando uma imagem ou fonte termina de carregar: as medidas antigas deixam de valer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, media, seen]);
}
