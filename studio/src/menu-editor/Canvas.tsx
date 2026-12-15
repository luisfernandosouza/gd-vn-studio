import { hiddenByGallery, type GalleryView } from './gallery-view';
import { useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { LogicalDocument } from '../document';
import { SAFE_AREA, aspectRatio, frameFor, layoutScreen, type AspectId, type Rect } from './layout';
import { INTERACTIVE_TYPES, setsOf, type Json } from './model';
import { viewAsset } from '../stream-mode/model';
import { useStreamView } from '../stream-mode/view';
import { snapValue } from './snap';
import { styleCss, type ViewState } from './view-state';
import { useT } from '../i18n';
import { MediaImage } from '../media';
import { assetsOf } from '../assets/model';

export interface CanvasProps {
  doc: LogicalDocument;
  screen: Json;
  aspect: AspectId;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Posição final de um arraste ou de uma tecla de seta. `coalesce` junta teclas seguidas num passo de undo. */
  onMove: (id: string, position: [number, number], coalesce?: string) => void;
  viewState: ViewState;
  snap: boolean;
  safeArea: boolean;
  /** Prévia ao vivo: o clique executa as ações e as setas movem o foco. */
  /** Galeria: seções ligadas e o interruptor "tudo desbloqueado" (Req §11.1). */
  gallery?: GalleryView;
  preview?: { focus: string | null; states: Record<string, string>; text: (e: Json, field: 'text' | 'label' | 'tooltip') => string; onActivate: (id: string) => void; onKey: (e: ReactKeyboardEvent) => void };
}

function elementText(e: Json, text: CanvasProps['preview']): string {
  const field = typeof e.text === 'string' ? 'text' : 'label';
  const raw = (e[field] as string | undefined) ?? '';
  return text ? text.text(e, field) : raw;
}

export function Canvas({ doc, screen, aspect, selectedId, onSelect, onMove, viewState, snap, safeArea, preview, gallery }: CanvasProps) {
  const t = useT();
  const stream = useStreamView((s) => s.on);
  const frame = frameFor(doc, aspect);
  const rects = layoutScreen(screen, frame);
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; position: [number, number] } | null>(null);
  const topLevel = new Set(((screen.elements ?? []) as Json[]).map((e) => String(e.id)));
  const set = typeof screen.set === 'string' ? setsOf(doc).find((s) => s.id === screen.set) : undefined;

  const pct = (r: Rect): CSSProperties => ({ left: `${(r.x / frame.width) * 100}%`, top: `${(r.y / frame.height) * 100}%`, width: `${(r.w / frame.width) * 100}%`, height: `${(r.h / frame.height) * 100}%` });

  const otherTargets = (id: string): { xs: number[]; ys: number[] } => {
    const xs = [0.5];
    const ys = [0.5];
    for (const [other, r] of rects) {
      if (other === id) continue;
      xs.push(r.x / frame.width, (r.x + r.w / 2) / frame.width, (r.x + r.w) / frame.width);
      ys.push(r.y / frame.height, (r.y + r.h / 2) / frame.height, (r.y + r.h) / frame.height);
    }
    return { xs, ys };
  };

  const pointerFraction = (e: ReactPointerEvent): [number, number] => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !box.width || !box.height) return [0, 0];
    return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  };

  const down = (e: ReactPointerEvent, el: Json) => {
    e.stopPropagation();
    const id = String(el.id);
    onSelect(id);
    if (preview || !topLevel.has(id) || el.type === 'hotspot') return;
    const [fx, fy] = pointerFraction(e);
    const pos = (el.position as [number, number] | undefined) ?? [0.5, 0.5];
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDrag({ id, dx: pos[0] - fx, dy: pos[1] - fy, position: pos });
  };
  const move = (e: ReactPointerEvent) => {
    if (!drag) return;
    const [fx, fy] = pointerFraction(e);
    const t = otherTargets(drag.id);
    setDrag({ ...drag, position: [snapValue(fx + drag.dx, t.xs, snap), snapValue(fy + drag.dy, t.ys, snap)] });
  };
  const up = () => {
    if (!drag) return;
    const original = (((screen.elements ?? []) as Json[]).find((x) => x.id === drag.id)?.position as [number, number] | undefined) ?? [0.5, 0.5];
    if (drag.position[0] !== original[0] || drag.position[1] !== original[1]) onMove(drag.id, drag.position, undefined);
    setDrag(null);
  };

  const keyDown = (e: ReactKeyboardEvent, el: Json) => {
    e.stopPropagation(); // o elemento dentro de um container não repete a tecla no grupo
    if (preview) return preview.onKey(e);
    const id = String(el.id);
    const step = e.shiftKey ? 0.05 : 0.005;
    const dir: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = dir[e.key];
    if (!d || !topLevel.has(id)) return;
    e.preventDefault();
    const pos = (el.position as [number, number] | undefined) ?? [0.5, 0.5];
    onMove(id, [pos[0] + d[0], pos[1] + d[1]], `move:${id}`);
  };

  const render = (el: Json): React.ReactNode => {
    const id = String(el.id);
    const base = rects.get(id);
    if (!base) return null;
    if (gallery && hiddenByGallery(el, gallery)) return null;
    const r = drag?.id === id ? { ...base, x: drag.position[0] * frame.width - (((el.pivot as number[] | undefined)?.[0] ?? 0.5) * base.w), y: drag.position[1] * frame.height - (((el.pivot as number[] | undefined)?.[1] ?? 0.5) * base.h) } : base;
    const interactive = INTERACTIVE_TYPES.includes(String(el.type));
    const stateNow: ViewState = preview ? (preview.focus === id ? 'focus' : 'normal') : selectedId === id ? viewState : 'normal';
    const label = elementText(el, preview);
    const common = {
      key: id,
      'data-element': id,
      'data-type': String(el.type),
      className: `me-el me-el-${String(el.type)}${selectedId === id ? ' me-selected' : ''}${preview?.focus === id ? ' me-focused' : ''}`,
      style: { ...pct(r), ...(el.type === 'button' || el.type === 'label' ? styleCss(doc, el, stateNow) : {}), zIndex: Number(el.z ?? 0) },
      onPointerDown: (e: ReactPointerEvent) => down(e, el),
      onKeyDown: (e: ReactKeyboardEvent) => keyDown(e, el),
    };
    if (el.type === 'container') {
      return (
        <div {...common} role="group" aria-label={t('studio/menu/group', { id })} tabIndex={-1}>
          {((el.children ?? []) as Json[]).map(render)}
        </div>
      );
    }
    return (
      <div {...common} role={interactive ? 'button' : undefined} tabIndex={interactive ? 0 : -1} aria-label={`${String(el.type)} ${id}`} aria-pressed={selectedId === id} onClick={() => preview && interactive && preview.onActivate(id)}>
        {el.type === 'gallery_grid' && gallery ? <span>{t(gallery.unlockAll ? 'studio/menu/gallery_unlocked' : 'studio/menu/gallery_locked', { source: String(el.source) })}</span> : el.type === 'image' ? <ImageLabel doc={doc} el={el} stream={stream} /> : el.type === 'hotspot' ? <span>{label || id}</span> : el.type === 'button' && !label && el.icon ? <span>{String(el.icon)}</span> : <span>{label || (interactive ? id : '')}</span>}
      </div>
    );
  };

  const flat = ((screen.elements ?? []) as Json[]).slice().sort((a, b) => Number(a.z ?? 0) - Number(b.z ?? 0));
  return (
    <div className="me-canvas-wrap">
      <div ref={ref} className="me-canvas" data-testid="canvas" data-aspect={aspect} style={{ aspectRatio: String(aspectRatio(aspect)) }} onPointerMove={move} onPointerUp={up} onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}>
        {set && (
          <div className="me-set" aria-hidden="true">
            {((set.layers ?? []) as Json[]).map((l) => (
              <span key={String(l.id)} className="me-layer" style={{ left: `${((l.position as number[] | undefined)?.[0] ?? 0.5) * 100}%`, top: `${((l.position as number[] | undefined)?.[1] ?? 0.5) * 100}%` }}>
                {String(preview?.states[`set:${String(l.id)}`] ?? l.id)}
              </span>
            ))}
          </div>
        )}
        {safeArea && <div className="me-safe" data-testid="safe-area" style={{ inset: `${SAFE_AREA * 100}%` }} aria-hidden="true" />}
        {flat.map(render)}
      </div>
    </div>
  );
}

/** Imagem da tela; com "Ver como modo stream" ligado, a substituta, ou o espaço neutro se o asset está escondido. */
function ImageLabel({ doc, el, stream }: { doc: LogicalDocument; el: Json; stream: boolean }) {
  const t = useT();
  const id = String(el.asset || '');
  const v = viewAsset(doc, stream, id);
  if (v.id === null) return <span data-stream-view="hidden">{String(doc.project.content_filter && (doc.project.content_filter as Json).placeholder ? (doc.project.content_filter as Json).placeholder : t('studio/menu/image_hidden'))}</span>;
  const label = <span data-stream-view={v.changed ? 'replaced' : undefined}>{v.id || t('studio/menu/image')}</span>;
  const record = v.id ? assetsOf(doc)[v.id] : undefined;
  if (!record || !['image', 'background', 'sprite'].includes(record.type)) return label;
  return (
    <span className="me-image" data-stream-view={v.changed ? 'replaced' : undefined}>
      <MediaImage path={record.path} alt={v.id} fallback={label} />
    </span>
  );
}
