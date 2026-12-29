import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { Frame, Rect } from './layout';

/** Folga em volta da tela, para a borda dela e a seleção não encostarem nos painéis. */
const STAGE_MARGIN = 20;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;
export const ZOOM_STEP = 1.25;

export interface CanvasView {
  zoom: number;
  pan: [number, number];
  /** A tela inteira está ajustada à janela e acompanha o tamanho dela. */
  fitted: boolean;
  fit: () => void;
  /** Aproxima por `factor`, mantendo parado o ponto da área de edição (o centro, sem ele). */
  zoomBy: (factor: number, at?: [number, number]) => void;
  panBy: (dx: number, dy: number) => void;
  /** Ponto da janela em pixels da resolução base. */
  toWorld: (clientX: number, clientY: number) => [number, number];
  /** Retângulo da tela em pixels da área de edição. */
  toStage: (r: Rect) => { left: number; top: number; width: number; height: number };
}

/** Tamanho do espaço da área de edição, medido na janela. */
function useBoxSize(ref: RefObject<HTMLElement | null>): [number, number] {
  const [size, setSize] = useState<[number, number]>([0, 0]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (): void => setSize((old) => (old[0] === el.clientWidth && old[1] === el.clientHeight ? old : [el.clientWidth, el.clientHeight]));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** Zoom e deslocamento da área de edição. A roda com Ctrl aproxima no ponteiro; sem ela, desliza a tela já aproximada. */
export function useCanvasView(stage: RefObject<HTMLElement | null>, frame: Frame): CanvasView {
  const [w, h] = useBoxSize(stage);
  const [own, setOwn] = useState<{ zoom: number; pan: [number, number] } | null>(null);

  const fitView = useMemo(() => {
    // sem medida (testes), metade do tamanho
    const zoom = w > 0 && h > 0 ? Math.max(MIN_ZOOM, Math.min((w - 2 * STAGE_MARGIN) / frame.width, (h - 2 * STAGE_MARGIN) / frame.height)) : 0.5;
    return { zoom, pan: [Math.max(0, (w - frame.width * zoom) / 2), Math.max(0, (h - frame.height * zoom) / 2)] as [number, number] };
  }, [w, h, frame.width, frame.height]);
  const { zoom, pan } = own ?? fitView;

  const zoomBy = useCallback(
    (factor: number, at?: [number, number]) =>
      setOwn((old) => {
        const v = old ?? fitView;
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
        const [x, y] = at ?? [w / 2, h / 2];
        return { zoom: next, pan: [x - ((x - v.pan[0]) * next) / v.zoom, y - ((y - v.pan[1]) * next) / v.zoom] };
      }),
    [fitView, w, h],
  );
  const panBy = useCallback(
    (dx: number, dy: number) =>
      setOwn((old) => {
        const v = old ?? fitView;
        return { zoom: v.zoom, pan: [v.pan[0] + dx, v.pan[1] + dy] };
      }),
    [fitView],
  );
  const fit = useCallback(() => setOwn(null), []);

  const fitted = own === null;
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    // React registra `wheel` como passivo; só um ouvinte próprio impede a página de aproximar junto
    const onWheel = (e: WheelEvent): void => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const box = el.getBoundingClientRect();
        zoomBy(Math.exp(-Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100) * 0.002), [e.clientX - box.left, e.clientY - box.top]);
      } else if (!fitted) {
        e.preventDefault();
        panBy(e.shiftKey ? -e.deltaY : -e.deltaX, e.shiftKey ? 0 : -e.deltaY);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stage, fitted, zoomBy, panBy]);

  return {
    zoom,
    pan,
    fitted,
    fit,
    zoomBy,
    panBy,
    toWorld: (x, y) => {
      const box = stage.current?.getBoundingClientRect();
      return [(x - (box?.left ?? 0) - pan[0]) / zoom, (y - (box?.top ?? 0) - pan[1]) / zoom];
    },
    toStage: (r) => ({ left: pan[0] + r.x * zoom, top: pan[1] + r.y * zoom, width: r.w * zoom, height: r.h * zoom }),
  };
}
