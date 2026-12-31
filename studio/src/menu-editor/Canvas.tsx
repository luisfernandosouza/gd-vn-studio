import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useStreamView } from '../stream-mode/view';
import { Backdrop } from './Backdrop';
import { CanvasOverlay } from './CanvasOverlay';
import { ElementView } from './ElementView';
import { dropSlot, editRect, isCover, isResizable, minimumSize, moveFields, naturalSize, resizeFields, topSelection, type DropSlot, type ElementChange } from './edit';
import { hiddenByGallery, type GalleryView } from './gallery-view';
import { dragSource, dragTo, dropFields, groupAt, type DragContext, type DragResult, type DragSource } from './gesture';
import { aspectRatio, frameFor, layoutOf, type AspectId, type LayoutOptions, type Rect } from './layout';
import { groupOf, markedIds, sharedGroup, wholeGroups } from './layers';
import { findElement, isInteractive, walkElements, type Json } from './model';
import { HANDLES, NO_SNAP, overlaps, resizeRect, snapLines, type Guide, type Handle, type SnapOptions } from './snap';
import { elementName } from './names';
import { StaticScreen } from './StaticScreen';
import { TextOverlay } from './TextOverlay';
import { textFieldOf } from './text-field';
import type { CanvasMeasure } from './use-measure';
import { ZOOM_STEP, useCanvasView } from './use-view';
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
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
  /** Campos novos de um ou mais itens. `coalesce` junta teclas seguidas num passo de undo. */
  onChange: (changes: ElementChange[], how: { resize?: boolean; coalesce?: string }) => void;
  /** Itens que mudam de lugar numa lista, entram num grupo ou saem dele (`parentId` nulo, com a posição em `fields`). */
  onTransfer: (ids: string[], to: { parentId: string | null; index?: number; fields?: Record<string, Record<string, unknown>> }) => void;
  onText: (id: string, field: 'text' | 'label', value: string) => void;
  /** Vai começar a escrever na tela: a prévia precisa estar no idioma do projeto. */
  onTextStart: () => void;
  /** Cada valor novo pede para escrever o texto do item escolhido (menu de contexto). */
  writeRequest: number;
  viewState: ViewState;
  /** Tela que ainda é a do jogo: dá para ver e aproximar, não para mudar. */
  readOnly?: boolean;
  /** Tela que usa o cenário em edição: aparece apagada por cima, só para o autor se situar. */
  over?: Json | null;
  /** Estado mostrado de cada camada do cenário em edição. */
  layerStates?: Record<string, string>;
  ref?: Ref<CanvasHandle>;
  snap: boolean;
  safeArea: boolean;
  /** Galeria: seções ligadas e o interruptor "tudo desbloqueado" (Req §11.1). */
  gallery?: GalleryView;
  /** Prévia ao vivo: o clique executa as ações e as setas movem o foco. */
  preview?: { focus: string | null; states: Record<string, string>; onActivate: (id: string) => void; onKey: (e: ReactKeyboardEvent) => void };
}

/** O que a biblioteca usa para soltar um item novo na tela; os pontos são da janela. */
export interface CanvasHandle {
  /** Mostra onde o item cairia. */
  hover: (element: Json, x: number, y: number) => boolean;
  leave: () => void;
  /** O item com a posição do ponto, e a lista em que entra; `null` fora da área de edição. */
  place: (element: Json, x: number, y: number) => { element: Json; parentId?: string; index?: number } | null;
}

/** Abaixo disto, em pixels da janela, o gesto é um clique que tremeu, não um arraste. */
const DRAG_THRESHOLD = 3;
/** Distância de encaixe, em pixels da janela. */
const SNAP_PIXELS = 6;

interface Start {
  x: number;
  y: number;
}
type Gesture =
  /** Botão apertado sobre itens. `click` é o item a escolher se não virar arraste. */
  | ({ kind: 'press'; source: DragSource | null; click: string | null } & Start)
  | ({ kind: 'move'; source: DragSource; result: DragResult } & Start)
  | ({ kind: 'resize'; id: string; handle: Handle; from: Rect; min: [number, number]; ratio: boolean; now: { rect: Rect; guides: Guide[] } | null } & Start)
  /** `click` é a camada de fundo escolhida se a caixa não chegar a abrir. */
  | ({ kind: 'marquee'; toX: number; toY: number; add: readonly string[]; click: string | null } & Start)
  | ({ kind: 'pan' } & Start);

const idAt = (target: EventTarget): string | null => (target as Element).closest?.('[data-element]')?.getAttribute('data-element') ?? null;

export function Canvas(props: CanvasProps) {
  const { doc, screen, aspect, measure, text, runtimeText, conditional, selected, onSelect, onChange, onTransfer, onText, onTextStart, writeRequest, viewState, snap, safeArea, preview, gallery, readOnly = false, over, layerStates, ref } = props;
  const t = useT();
  const stream = useStreamView((s) => s.on);
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const keepFocus = useRef(false);
  const [incoming, setIncoming] = useState<DropSlot | null>(null);

  const frame = useMemo(() => frameFor(doc, aspect), [doc, aspect]);
  const view = useCanvasView(stage, frame);
  const options = useMemo<LayoutOptions>(
    () => ({ measure, text, runtimeText, hidden: (e) => (gallery ? hiddenByGallery(e, gallery) : false) || (!conditional && Array.isArray(e.visible_if) && e.visible_if.length > 0) }),
    [measure, text, runtimeText, gallery, conditional],
  );
  const saved = useMemo(() => layoutOf(doc, screen, frame, options), [doc, screen, frame, options]);

  // durante o redimensionamento a tela é refeita com o tamanho novo: o que se vê é o que vai ser gravado
  const resizing = gesture?.kind === 'resize' && gesture.now ? gesture : null;
  const shownScreen = useMemo(() => (resizing ? withFields(screen, resizing.id, (e, inGroup) => resizeFields(e, resizing.now!.rect, frame, inGroup, resizing.from)) : screen), [screen, resizing, frame]);
  const { rects, fonts } = useMemo(() => (shownScreen === screen ? saved : layoutOf(doc, shownScreen, frame, options)), [doc, screen, shownScreen, saved, frame, options]);

  const locked = useMemo(() => markedIds(screen, 'locked'), [screen]);
  // o olho só vale na edição: a prévia ao vivo mostra a tela como o jogo
  const live = preview !== undefined;
  const concealed = useMemo(() => (live ? new Set<string>() : markedIds(screen, 'hidden')), [screen, live]);
  const fixed = useMemo(() => new Set([...locked, ...concealed]), [locked, concealed]);
  const ctx: DragContext = { doc, screen, rects: saved.rects, frame, options, fixed };
  const single = selected.length === 1 ? findElement(screen, selected[0]!) : null;

  const snapFor = (moving: ReadonlySet<string>, off: boolean): SnapOptions => {
    if (off || !snap) return NO_SNAP;
    const others = [...saved.rects].filter(([id]) => !moving.has(id)).map(([, r]) => r);
    return { lines: snapLines(frame, others, safeArea), distance: SNAP_PIXELS / view.zoom, grid: true };
  };

  // ---------------------------------------------------------------- ponteiro

  const down = (e: ReactPointerEvent): void => {
    if (preview || (e.target as Element).closest('.me-writing')) return;
    const at = { x: e.clientX, y: e.clientY };
    if (e.button === 1 || (e.button === 0 && readOnly)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setGesture({ kind: 'pan', ...at });
      return;
    }
    if (e.button !== 0) return;
    keepFocus.current = true;
    const handle = HANDLES.find((h) => h.id === (e.target as Element).closest('[data-handle]')?.getAttribute('data-handle'));
    if (handle && single) {
      e.preventDefault();
      const id = String(single.element.id);
      const from = saved.rects.get(id)!;
      setGesture({ kind: 'resize', id, handle, from, min: minimumSize(doc, single.element, from.w, frame, options), ratio: single.element.type === 'image' || single.element.type === 'layer', now: null, ...at });
      return;
    }
    const parentTag = (e.target as Element).closest('[data-parent]')?.getAttribute('data-parent');
    const id = parentTag ?? idAt(e.target);
    if (!id) {
      const add = e.shiftKey || e.ctrlKey || e.metaKey ? selected : [];
      if (!add.length) onSelect([]);
      setGesture({ kind: 'marquee', toX: at.x, toY: at.y, add, click: null, ...at });
      return;
    }
    const whole = parentTag ? [id] : pickWhole(screen, id, selected);
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      onSelect(selected.includes(id) ? selected.filter((x) => !whole.includes(x)) : union(selected, whole));
      return;
    }
    const target = findElement(screen, id)?.element;
    if (target && isCover(target)) {
      // a camada de fundo ocupa tudo: arrastar em cima dela abre a caixa de seleção
      if (!selected.includes(id)) onSelect([]);
      setGesture({ kind: 'marquee', toX: at.x, toY: at.y, add: [], click: id, ...at });
      return;
    }
    // sobre algo já escolhido (ou dentro de um grupo escolhido) o arraste leva a seleção toda; o clique troca a escolha
    const held = !parentTag && isHeld(screen, id, selected);
    const ids = held ? selected : whole;
    if (!held) onSelect(whole);
    setGesture({ kind: 'press', source: dragSource(ctx, ids), click: held ? id : null, ...at });
  };

  /** O gesto com o ponteiro onde ele está agora. */
  const follow = (g: Gesture, e: ReactPointerEvent): Gesture => {
    const px = e.clientX - g.x;
    const py = e.clientY - g.y;
    const dx = px / view.zoom;
    const dy = py / view.zoom;
    switch (g.kind) {
      case 'press':
      case 'move': {
        if (!g.source || (g.kind === 'press' && Math.hypot(px, py) < DRAG_THRESHOLD)) return g;
        const straight = e.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy]) : [dx, dy];
        const result = dragTo(ctx, g.source, view.toWorld(e.clientX, e.clientY), straight[0]!, straight[1]!, snapFor(g.source.moving, e.altKey), e.ctrlKey || e.metaKey);
        return { kind: 'move', source: g.source, result, x: g.x, y: g.y };
      }
      case 'resize': {
        if (!g.now && Math.hypot(px, py) < DRAG_THRESHOLD) return g;
        // imagem mantém a proporção nos cantos; Shift inverte
        const now = resizeRect(g.from, g.handle, dx, dy, { ...snapFor(new Set([g.id]), e.altKey), min: g.min, keepRatio: g.ratio !== (e.shiftKey && findElement(screen, g.id)?.element.type !== 'layer') });
        return { ...g, now };
      }
      case 'marquee':
        return { ...g, toX: e.clientX, toY: e.clientY };
      case 'pan':
        return g;
    }
  };

  const move = (e: ReactPointerEvent): void => {
    if (!gesture) return;
    if (gesture.kind === 'pan') {
      view.panBy(e.clientX - gesture.x, e.clientY - gesture.y);
      setGesture({ kind: 'pan', x: e.clientX, y: e.clientY });
      return;
    }
    const next = follow(gesture, e);
    // só um arraste de verdade prende o ponteiro: preso desde o começo, o duplo clique perderia o item
    if (next !== gesture) e.currentTarget.setPointerCapture?.(e.pointerId);
    if (next.kind === 'marquee') onSelect(union(next.add, wholeGroups(screen, inMarquee(next))));
    if (next !== gesture) setGesture(next);
  };

  const up = (e: ReactPointerEvent): void => {
    if (!gesture) return;
    setGesture(null);
    const g = follow(gesture, e);
    if (g.kind === 'press') {
      if (g.click) onSelect([g.click]);
    } else if (g.kind === 'marquee') {
      if (g.click && Math.hypot(g.toX - g.x, g.toY - g.y) < DRAG_THRESHOLD) onSelect([g.click]);
    } else if (g.kind === 'move') {
      const { source, result } = g;
      if (result.slot) onTransfer(source.ids, { parentId: result.slot.parentId, index: result.slot.index });
      else {
        const changes = dropFields(ctx, source, result.dx, result.dy);
        if (source.fromGroup) onTransfer(source.ids, { parentId: null, fields: Object.fromEntries(changes.map((c) => [c.elementId, c.fields])) });
        else onChange(changes, {});
      }
    } else if (g.kind === 'resize' && g.now) {
      const ref = findElement(screen, g.id);
      if (ref) onChange([{ elementId: g.id, fields: resizeFields(ref.element, g.now.rect, frame, ref.parent !== null, g.from) }], { resize: true });
    }
  };

  const marqueeRect = (g: { x: number; y: number; toX: number; toY: number }): Rect => {
    const [ax, ay] = view.toWorld(g.x, g.y);
    const [bx, by] = view.toWorld(g.toX, g.toY);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) };
  };
  const inMarquee = (g: { x: number; y: number; toX: number; toY: number }): string[] => {
    const box = marqueeRect(g);
    return ((screen.elements ?? []) as Json[]).filter((el) => saved.rects.has(String(el.id)) && !fixed.has(String(el.id)) && !isCover(el) && overlaps(box, editRect(el, saved.rects.get(String(el.id))!))).map((el) => String(el.id));
  };

  // ----------------------------------------------------------------- teclado

  const write = (id: string): boolean => {
    const ref = findElement(screen, id);
    if (!ref || readOnly || fixed.has(id) || !textFieldOf(ref.element) || !saved.rects.has(id)) return false;
    onSelect([id]);
    onTextStart();
    setWriting(id);
    return true;
  };

  const [answered, setAnswered] = useState(writeRequest);
  if (answered !== writeRequest) {
    setAnswered(writeRequest);
    if (single && textFieldOf(single.element) && saved.rects.has(selected[0]!) && !fixed.has(selected[0]!)) setWriting(selected[0]!);
  }

  const nudge = (dx: number, dy: number): void => {
    const source = dragSource(ctx, selected);
    if (!source) return;
    if (!source.fromGroup) {
      onChange(
        source.ids.map((id) => ({ elementId: id, fields: moveFields(findElement(screen, id)!.element, { ...saved.rects.get(id)!, x: saved.rects.get(id)!.x + dx, y: saved.rects.get(id)!.y + dy }, frame) })),
        { coalesce: `move:${source.ids.join()}` },
      );
      return;
    }
    // dentro de um grupo a seta troca o item de lugar na lista
    const refs = source.ids.map((id) => findElement(screen, id)!);
    const parent = refs[0]!.parent;
    if (!parent || refs.some((r) => r.parent !== parent)) return;
    const layout = String(parent.layout ?? 'column');
    const step = layout === 'grid' ? Math.sign(dx) + Math.sign(dy) * Number(parent.columns ?? 2) : Math.sign(layout === 'row' ? dx : dy);
    const first = Math.min(...refs.map((r) => r.index));
    const last = Math.max(...refs.map((r) => r.index));
    if (step === 0 || first + step < 0 || last + step >= refs[0]!.siblings.length) return;
    onTransfer(source.ids, { parentId: String(parent.id), index: step < 0 ? first + step : last + step + 1 });
  };

  const keyDown = (e: ReactKeyboardEvent): void => {
    const id = idAt(e.target);
    if (!id) return;
    if (preview) return preview.onKey(e);
    // o que não é daqui (Ctrl+Z, Ctrl+C…) segue para o editor e para o app
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    keepFocus.current = true;
    const step = e.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === 'Escape') {
      if (gesture) setGesture(null);
      else {
        const parent = single?.parent;
        // de um item sozinho para o grupo dele, e dele para nada
        const group = sharedGroup(screen, selected) === null ? [] : wholeGroups(screen, selected);
        onSelect(parent ? [String(parent.id)] : group.length > selected.length ? group : []);
      }
    } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
      if (e.shiftKey && e.key === ' ') onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
      else if (e.key === ' ' || !(selected.length === 1 && selected[0] === id && write(id))) onSelect([id]);
    } else if (arrows[e.key]) {
      // com o foco num item que não está escolhido, a seta age sobre ele
      if (!isHeld(screen, id, selected)) onSelect([id]);
      if (selected.length === 0 || !isHeld(screen, id, selected)) return void e.preventDefault();
      nudge(...arrows[e.key]!);
    } else return;
    e.preventDefault();
  };

  // ------------------------------------------------------------------ desenho

  const previewFocus = preview?.focus ?? null;
  const previewStates = preview?.states;
  const previewing = preview !== undefined;
  // a tela só é redesenhada quando o conteúdo muda: arrastar mexe nos nós que já existem (abaixo)
  const content = useMemo(() => {
    const chosen = new Set(selected);
    const render = (el: Json, parent: Rect | null): ReactNode => {
      const id = String(el.id);
      const own = rects.get(id);
      if (!own) return null;
      const r = previewing ? own : editRect(el, own);
      const type = String(el.type);
      const common = {
        'data-element': id,
        'data-type': type,
        className: `me-el me-el-${type}${chosen.has(id) ? ' me-selected' : ''}${previewFocus === id ? ' me-focused' : ''}${!previewing && fixed.has(id) ? ' me-fixed' : ''}${concealed.has(id) ? ' me-concealed' : ''}`,
        style: { left: r.x - (parent?.x ?? 0), top: r.y - (parent?.y ?? 0), width: r.w, height: r.h, zIndex: Number(el.z ?? 0) } as CSSProperties,
      };
      if (type === 'container') {
        const children = (el.children ?? []) as Json[];
        return (
          <div key={id} {...common} role="group" aria-label={t('studio/menu/group', { id })} tabIndex={previewing || readOnly || fixed.has(id) ? -1 : 0}>
            {children.length || previewing ? children.map((c) => render(c, r)) : <span className="me-group-empty">{t('studio/menu/group_empty')}</span>}
          </div>
        );
      }
      const interactive = isInteractive(el);
      const state: ViewState = previewing ? (previewFocus === id ? 'focus' : 'normal') : chosen.has(id) ? viewState : 'normal';
      const focusable = previewing ? interactive : !readOnly && !fixed.has(id);
      return (
        <div key={id} {...common} role={focusable ? 'button' : undefined} tabIndex={focusable ? 0 : -1} aria-label={`${type} ${id}`} aria-pressed={focusable ? chosen.has(id) : undefined}>
          <ElementView doc={doc} el={el} state={state} font={fonts.get(id)} measure={measure} stream={stream} gallery={gallery} text={text} runtimeText={runtimeText} layerState={layerStates?.[id]} />
        </div>
      );
    };
    return (
      <>
        <Backdrop doc={doc} screen={shownScreen} frame={frame} measure={measure} stream={stream} states={previewStates} />
        {((shownScreen.elements ?? []) as Json[]).map((el) => render(el, null))}
        {over && (
          <div className="me-over" aria-hidden="true">
            <StaticScreen doc={doc} screen={over} frame={frame} layout={layoutOf(doc, over, frame, options)} measure={measure} text={text} runtimeText={runtimeText} gallery={gallery} bare />
          </div>
        )}
      </>
    );
  }, [doc, shownScreen, rects, fonts, frame, measure, stream, gallery, text, runtimeText, selected, viewState, previewing, previewFocus, previewStates, readOnly, fixed, concealed, over, options, layerStates, t]);

  const dragging = gesture?.kind === 'move' ? gesture : null;
  useLayoutEffect(() => {
    if (!dragging) return;
    const nodes = dragging.source.ids.map((id) => world.current?.querySelector<HTMLElement>(`[data-element="${id}"]`)).filter((n) => n !== null && n !== undefined);
    for (const n of nodes) {
      n.style.transform = `translate(${dragging.result.dx}px, ${dragging.result.dy}px)`;
      n.classList.toggle('me-floating', dragging.result.slot !== null || dragging.source.fromGroup);
    }
    return () => {
      for (const n of nodes) {
        n.style.transform = '';
        n.classList.remove('me-floating');
      }
    };
  }, [dragging]);

  // item que mudou de grupo nasce de novo no DOM: o foco volta para ele, e o teclado continua de onde estava
  useLayoutEffect(() => {
    if (!keepFocus.current || writing || gesture || selected.length === 0) return;
    // só pega o foco que ficou solto na página ou na moldura da área de edição, nunca o de um campo
    if (document.activeElement && !document.activeElement.contains(stage.current)) return;
    world.current?.querySelector<HTMLElement>(`[data-element="${selected[0]!}"]`)?.focus({ preventScroll: true });
  }, [content, selected, writing, gesture]);

  const shift = (id: string, r: Rect): Rect => (dragging && dragging.source.moving.has(id) ? { ...r, x: r.x + dragging.result.dx, y: r.y + dragging.result.dy } : r);
  const outline = (id: string): Rect | null => {
    const ref = findElement(shownScreen, id);
    const r = rects.get(id);
    return ref && r ? shift(id, editRect(ref.element, r)) : null;
  };
  useImperativeHandle(ref, () => {
    const inside = (x: number, y: number): boolean => {
      const box = stage.current?.getBoundingClientRect();
      return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    };
    const slotAt = (element: Json, x: number, y: number): DropSlot | null => {
      const at = view.toWorld(x, y);
      const group = element.type === 'hotspot' || element.type === 'layer' ? null : groupAt(ctx, [], new Set(), at[0], at[1]);
      return group && dropSlot(group, saved.rects, new Set(), at[0], at[1]);
    };
    return {
      hover: (element, x, y) => {
        const ok = !readOnly && !preview && inside(x, y);
        setIncoming(ok ? slotAt(element, x, y) : null);
        return ok;
      },
      leave: () => setIncoming(null),
      place: (element, x, y) => {
        setIncoming(null);
        if (readOnly || preview || !inside(x, y)) return null;
        const slot = slotAt(element, x, y);
        if (slot) return { element, parentId: slot.parentId, index: slot.index };
        const [cx, cy] = view.toWorld(x, y);
        const [w, h] = element.type === 'hotspot' ? (element.area as { rect: number[] }).rect.slice(2).map((v, i) => v * frame.base[i as 0 | 1]) : naturalSize(doc, element, frame, options);
        return { element: { ...element, ...moveFields(element, { x: cx - w! / 2, y: cy - h! / 2, w: w!, h: h! }, frame) } };
      },
    };
  });

  const writingRef = writing ? findElement(screen, writing) : null;

  return (
    <div
      ref={stage}
      className={`me-stage${gesture?.kind === 'pan' ? ' me-panning' : ''}${readOnly ? ' me-readonly' : ''}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setGesture(null)}
      onKeyDown={keyDown}
      onClick={(e: ReactMouseEvent) => {
        const el = preview && idAt(e.target);
        if (el && isInteractive(findElement(screen, el)?.element ?? {})) preview.onActivate(el);
      }}
      onDoubleClick={(e) => {
        const id = !preview && !e.shiftKey && !e.ctrlKey && idAt(e.target);
        if (id) write(id);
      }}
      onContextMenu={(e) => {
        const id = !preview && idAt(e.target);
        if (id && !isHeld(screen, id, selected)) onSelect(pickWhole(screen, id, selected));
        else if (!id && !preview) onSelect([]);
      }}
    >
      <div
        ref={world}
        className="me-world"
        data-testid="canvas"
        data-aspect={aspect}
        style={{ width: frame.width, height: frame.height, aspectRatio: String(aspectRatio(aspect)), transform: `translate(${view.pan[0]}px, ${view.pan[1]}px) scale(${view.zoom})` }}
      >
        {content}
      </div>
      <CanvasOverlay
        frame={frame}
        view={view}
        safeArea={safeArea}
        outlines={preview || writing || readOnly ? [] : selected.map(outline).filter((r) => r !== null)}
        parent={!preview && !writing && !dragging && single?.parent ? { id: String(single.parent.id), name: elementName(single.parent, t), rect: rects.get(String(single.parent.id))! } : null}
        handles={single && !preview && !writing && !dragging && saved.rects.has(selected[0]!) && isResizable(single.element) && !fixed.has(selected[0]!) && !readOnly ? HANDLES.filter((h) => (single.element.type === 'layer' ? h.x !== 0 && h.y !== 0 : !single.parent || (h.x >= 0 && h.y >= 0))) : []}
        guides={dragging?.result.guides ?? resizing?.now?.guides ?? []}
        slot={dragging?.result.slot?.line ?? incoming?.line ?? null}
        marquee={gesture?.kind === 'marquee' && (gesture.toX !== gesture.x || gesture.toY !== gesture.y) ? marqueeRect(gesture) : null}
        readout={dragging && !dragging.result.slot ? 'position' : resizing ? 'size' : null}
      />
      {writingRef && writing && (
        <TextOverlay
          key={writing}
          element={writingRef.element}
          box={view.toStage(saved.rects.get(writing)!)}
          font={fonts.get(writing)}
          family={(id) => measure.family(id)}
          zoom={view.zoom}
          onDone={(value) => {
            const field = textFieldOf(writingRef.element)!;
            keepFocus.current = true;
            setWriting(null);
            if (value !== null && value !== String(writingRef.element[field] ?? '')) onText(writing, field, value);
          }}
        />
      )}
      {!preview && (
        <div className="me-zoom" role="group" aria-label={t('studio/menu/zoom')} onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" aria-label={t('studio/menu/zoom_out')} title={t('studio/menu/zoom_out')} onClick={() => view.zoomBy(1 / ZOOM_STEP)}>
            −
          </button>
          <output>{Math.round(view.zoom * 100)}%</output>
          <button type="button" aria-label={t('studio/menu/zoom_in')} title={t('studio/menu/zoom_in')} onClick={() => view.zoomBy(ZOOM_STEP)}>
            +
          </button>
          <button type="button" disabled={view.fitted} onClick={view.fit}>
            {t('studio/menu/zoom_fit')}
          </button>
        </div>
      )}
    </div>
  );
}

/** O que um clique num item escolhe: o grupo livre inteiro, ou só o item quando a seleção já está dentro do grupo. */
function pickWhole(screen: Json, id: string, selected: readonly string[]): string[] {
  const ref = findElement(screen, id);
  const group = ref && !ref.parent ? groupOf(ref.element) : null;
  if (group === null || (sharedGroup(screen, selected) === group && wholeGroups(screen, selected).length > selected.length)) return [id];
  return wholeGroups(screen, [id]);
}

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

/** O item está na seleção, ele mesmo ou dentro de um grupo escolhido. */
function isHeld(screen: Json, id: string, selected: readonly string[]): boolean {
  if (selected.includes(id)) return true;
  return topSelection(screen, selected).some((top) => {
    let has = false;
    walkElements({ id: '', elements: [findElement(screen, top)!.element] }, ({ element }) => (has ||= element.id === id));
    return has;
  });
}

/** A tela com alguns campos de um item trocados, sem mexer no documento. */
function withFields(screen: Json, id: string, fields: (e: Json, inGroup: boolean) => Record<string, unknown>): Json {
  const walk = (list: Json[], inGroup: boolean): Json[] =>
    list.map((e) => (e.id === id ? { ...e, ...fields(e, inGroup) } : Array.isArray(e.children) ? { ...e, children: walk(e.children as Json[], true) } : e));
  return { ...screen, elements: walk((screen.elements ?? []) as Json[], false) };
}
