import type { CSSProperties, ReactNode } from 'react';
import type { LogicalDocument } from '../document';
import { useStreamView } from '../stream-mode/view';
import { Backdrop } from './Backdrop';
import { ElementView } from './ElementView';
import type { GalleryView } from './gallery-view';
import type { Frame, LayoutOptions, ScreenLayout } from './layout';
import type { Json } from './model';
import type { CanvasMeasure } from './use-measure';

export interface StaticScreenProps {
  doc: LogicalDocument;
  screen: Json;
  frame: Frame;
  layout: ScreenLayout;
  measure: CanvasMeasure;
  text: (e: Json, field: 'text' | 'label' | 'tooltip') => string;
  runtimeText?: LayoutOptions['runtimeText'];
  gallery?: GalleryView;
  /** Sem o fundo: só os itens, por cima de outra coisa. */
  bare?: boolean;
}

/** A tela só para ver, sem nada que receba clique ou foco: miniaturas e a tela por cima do cenário em edição. */
export function StaticScreen({ doc, screen, frame, layout, measure, text, runtimeText, gallery, bare }: StaticScreenProps) {
  const stream = useStreamView((s) => s.on);
  const render = (el: Json, x: number, y: number): ReactNode => {
    const id = String(el.id);
    const r = layout.rects.get(id);
    if (!r) return null;
    const style: CSSProperties = { left: r.x - x, top: r.y - y, width: r.w, height: r.h, zIndex: Number(el.z ?? 0) };
    return (
      <div key={id} className="me-el" style={style}>
        {el.type === 'container' ? ((el.children ?? []) as Json[]).map((c) => render(c, r.x, r.y)) : el.type === 'hotspot' ? null : <ElementView doc={doc} el={el} state="normal" font={layout.fonts.get(id)} measure={measure} stream={stream} gallery={gallery} text={text} runtimeText={runtimeText} />}
      </div>
    );
  };
  return (
    <>
      {!bare && <Backdrop doc={doc} screen={screen} frame={frame} measure={measure} stream={stream} />}
      {((screen.elements ?? []) as Json[]).map((el) => render(el, 0, 0))}
    </>
  );
}
