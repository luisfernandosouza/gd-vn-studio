import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useStreamView } from '../stream-mode/view';
import { Backdrop } from './Backdrop';
import { ElementView } from './ElementView';
import { hiddenByGallery, type GalleryView } from './gallery-view';
import { SAFE_AREA, aspectRatio, frameFor, layoutOf, positionFor, type AspectId, type Frame, type LayoutOptions, type Rect } from './layout';
import { isInteractive, type Json } from './model';
import { snapValue } from './snap';
import type { CanvasMeasure } from './use-measure';
import type { ViewState } from './view-state';

export interface CanvasProps {
  doc: LogicalDocument;
  screen: Json;
  aspect: AspectId;
  measure: CanvasMeasure;
  /** Texto do elemento no idioma da prévia. */
  text: (e: Json, field: 'text' | 'label' | 'tooltip') => string;
  runtimeText?: LayoutOptions['runtimeText'];
  /** Mostra também os itens com condição de aparecer; sem isto eles saem do lugar, como no jogo. */
  conditional: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Posição final de um arraste ou de uma tecla de seta. `coalesce` junta teclas seguidas num passo de undo. */
  onMove: (id: string, position: [number, number], coalesce?: string) => void;
  viewState: ViewState;
  snap: boolean;
  safeArea: boolean;
  /** Galeria: seções ligadas e o interruptor "tudo desbloqueado" (Req §11.1). */
  gallery?: GalleryView;
  /** Prévia ao vivo: o clique executa as ações e as setas movem o foco. */
  preview?: { focus: string | null; states: Record<string, string>; onActivate: (id: string) => void; onKey: (e: ReactKeyboardEvent) => void };
}

/** Folga em volta da tela, para a borda dela e a seleção não encostarem nos painéis. */
const STAGE_MARGIN = 20;
/** Abaixo disto, em pixels da janela, o gesto é um clique que tremeu, não um arraste. */
const DRAG_THRESHOLD = 3;

interface Drag {
  id: string;
  startX: number;
  startY: number;
  moved: boolean;
  dx: number;
  dy: number;
}

/** Tamanho do espaço da área de edição, medido na janela. */
function useBoxSize(ref: React.RefObject<HTMLElement | null>): [number, number] {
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

export function Canvas({ doc, screen, aspect, measure, text, runtimeText, conditional, selectedId, onSelect, onMove, viewState, snap, safeArea, preview, gallery }: CanvasProps) {
  const t = useT();
  const stream = useStreamView((s) => s.on);
  const stage = useRef<HTMLDivElement>(null);
  const [stageW, stageH] = useBoxSize(stage);
  const [drag, setDrag] = useState<Drag | null>(null);

  const frame = useMemo(() => frameFor(doc, aspect), [doc, aspect]);
  const { rects, fonts } = useMemo(
    () =>
      layoutOf(doc, screen, frame, {
        measure,
        text,
        runtimeText,
        hidden: (e) => (gallery ? hiddenByGallery(e, gallery) : false) || (!conditional && Array.isArray(e.visible_if) && e.visible_if.length > 0),
      }),
    [doc, screen, frame, measure, text, runtimeText, gallery, conditional],
  );
  const elements = (screen.elements ?? []) as Json[];
  const topLevel = new Set(elements.map((e) => String(e.id)));

  // a tela inteira sempre cabe no espaço; sem medida (testes), metade do tamanho
  const zoom = stageW > 0 && stageH > 0 ? Math.max(0.05, Math.min((stageW - 2 * STAGE_MARGIN) / frame.width, (stageH - 2 * STAGE_MARGIN) / frame.height)) : 0.5;
  const pan: [number, number] = [Math.max(0, (stageW - frame.width * zoom) / 2), Math.max(0, (stageH - frame.height * zoom) / 2)];
  const onStage = (r: Rect): CSSProperties => ({ left: pan[0] + r.x * zoom, top: pan[1] + r.y * zoom, width: r.w * zoom, height: r.h * zoom });

  const down = (e: ReactPointerEvent, el: Json): void => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const id = String(el.id);
    onSelect(id);
    if (preview || !topLevel.has(id) || el.type === 'hotspot') return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id, startX: e.clientX, startY: e.clientY, moved: false, dx: 0, dy: 0 });
  };
  const move = (e: ReactPointerEvent): void => {
    if (!drag) return;
    const px = e.clientX - drag.startX;
    const py = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(px, py) < DRAG_THRESHOLD) return;
    const el = elements.find((x) => String(x.id) === drag.id);
    const rect = rects.get(drag.id);
    if (!el || !rect) return;
    const to = snapPosition(el, { ...rect, x: rect.x + px / zoom, y: rect.y + py / zoom }, frame, snap ? otherTargets(rects, drag.id, frame) : { xs: [], ys: [] }, snap);
    setDrag({ ...drag, moved: true, dx: to[0] - rect.x, dy: to[1] - rect.y });
  };
  const up = (): void => {
    if (!drag) return;
    setDrag(null);
    const el = elements.find((x) => String(x.id) === drag.id);
    const rect = rects.get(drag.id);
    if (drag.moved && el && rect) onMove(drag.id, positionFor(el, { ...rect, x: rect.x + drag.dx, y: rect.y + drag.dy }, frame));
  };

  const keyDown = (e: ReactKeyboardEvent, el: Json): void => {
    // o elemento dentro de um grupo não repete a tecla no grupo; o que não é daqui (Ctrl+Z…) segue para o app
    if (e.target !== e.currentTarget) return;
    if (preview) return preview.onKey(e);
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const id = String(el.id);
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
      return;
    }
    const step = e.shiftKey ? 0.05 : 0.005;
    const dir: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = dir[e.key];
    if (!d || !topLevel.has(id) || el.type === 'hotspot') return;
    e.preventDefault();
    const pos = (el.position as [number, number] | undefined) ?? [0.5, 0.5];
    onMove(id, [pos[0] + d[0], pos[1] + d[1]], `move:${id}`);
  };

  const render = (el: Json, parent: Rect | null): ReactNode => {
    const id = String(el.id);
    const r = rects.get(id);
    if (!r) return null;
    const type = String(el.type);
    const interactive = isInteractive(el);
    const dragging = drag?.id === id && drag.moved;
    const style: CSSProperties = { left: r.x - (parent?.x ?? 0), top: r.y - (parent?.y ?? 0), width: r.w, height: r.h, zIndex: Number(el.z ?? 0), transform: dragging ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined };
    const common = {
      'data-element': id,
      'data-type': type,
      className: `me-el me-el-${type}${selectedId === id ? ' me-selected' : ''}${preview?.focus === id ? ' me-focused' : ''}`,
      style,
      onPointerDown: (e: ReactPointerEvent) => down(e, el),
      onKeyDown: (e: ReactKeyboardEvent) => keyDown(e, el),
    };
    if (type === 'container') {
      const children = (el.children ?? []) as Json[];
      return (
        <div key={id} {...common} role="group" aria-label={t('studio/menu/group', { id })} tabIndex={preview ? -1 : 0}>
          {children.map((c) => render(c, r))}
        </div>
      );
    }
    const state: ViewState = preview ? (preview.focus === id ? 'focus' : 'normal') : selectedId === id ? viewState : 'normal';
    const focusable = preview ? interactive : true;
    return (
      <div key={id} {...common} role={focusable ? 'button' : undefined} tabIndex={focusable ? 0 : -1} aria-label={`${type} ${id}`} aria-pressed={focusable ? selectedId === id : undefined} onClick={() => preview && interactive && preview.onActivate(id)}>
        <ElementView doc={doc} el={el} state={state} font={fonts.get(id)} measure={measure} stream={stream} gallery={gallery} text={text} runtimeText={runtimeText} />
      </div>
    );
  };

  const selectedRect = selectedId && !preview ? rects.get(selectedId) : undefined;
  const moving = drag?.moved && drag.id === selectedId ? drag : null;
  return (
    <div
      ref={stage}
      className="me-stage"
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDrag(null)}
      onPointerDown={(e) => {
        if (e.button === 0 && !preview) onSelect(null);
      }}
    >
      <div
        className="me-world"
        data-testid="canvas"
        data-aspect={aspect}
        style={{ width: frame.width, height: frame.height, aspectRatio: String(aspectRatio(aspect)), transform: `translate(${pan[0]}px, ${pan[1]}px) scale(${zoom})` }}
      >
        <Backdrop doc={doc} screen={screen} frame={frame} measure={measure} stream={stream} states={preview?.states} />
        {elements.map((el) => render(el, null))}
      </div>
      <div className="me-overlay" aria-hidden="true">
        {safeArea && <div className="me-safe" data-testid="safe-area" style={onStage({ x: frame.width * SAFE_AREA, y: frame.height * SAFE_AREA, w: frame.width * (1 - 2 * SAFE_AREA), h: frame.height * (1 - 2 * SAFE_AREA) })} />}
        {selectedRect && <div className="me-selection" style={onStage(moving ? { ...selectedRect, x: selectedRect.x + moving.dx, y: selectedRect.y + moving.dy } : selectedRect)} />}
      </div>
    </div>
  );
}

/** Linhas em que um item encaixa, em fração da área visível: o centro dela e as bordas e centros dos outros itens. */
function otherTargets(rects: Map<string, Rect>, id: string, frame: Frame): { xs: number[]; ys: number[] } {
  const xs = [0.5];
  const ys = [0.5];
  for (const [other, r] of rects) {
    if (other === id) continue;
    xs.push(r.x / frame.width, (r.x + r.w / 2) / frame.width, (r.x + r.w) / frame.width);
    ys.push(r.y / frame.height, (r.y + r.h / 2) / frame.height, (r.y + r.h) / frame.height);
  }
  return { xs, ys };
}

/** Canto do item depois do encaixe do ponto de apoio (`pivot`) dele. */
function snapPosition(el: Json, r: Rect, frame: Frame, targets: { xs: number[]; ys: number[] }, grid: boolean): [number, number] {
  const [vx, vy] = (el.pivot as [number, number] | undefined) ?? [0.5, 0.5];
  const ax = snapValue((r.x + vx * r.w) / frame.width, targets.xs, grid) * frame.width;
  const ay = snapValue((r.y + vy * r.h) / frame.height, targets.ys, grid) * frame.height;
  return [ax - vx * r.w, ay - vy * r.h];
}
