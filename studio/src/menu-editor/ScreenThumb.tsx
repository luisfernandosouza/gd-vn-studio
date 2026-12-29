import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { LogicalDocument } from '../document';
import { baseFrame, layoutOf, type LayoutOptions } from './layout';
import type { Json } from './model';
import { StaticScreen } from './StaticScreen';
import type { CanvasMeasure } from './use-measure';

interface ThumbProps {
  doc: LogicalDocument;
  screen: Json;
  measure: CanvasMeasure;
  runtimeText?: LayoutOptions['runtimeText'];
  width?: number;
}
const fileText = (e: Json, field: 'text' | 'label' | 'tooltip'): string => (typeof e[field] === 'string' ? (e[field] as string) : '');

/** Miniatura de uma tela ou cenário, desenhada como na área de edição. Só é montada quando chega à parte visível da lista. */
export const ScreenThumb = memo(function ScreenThumb({ doc, screen, measure, runtimeText, width = 72 }: ThumbProps) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !box.current) return;
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [seen]);
  const frame = useMemo(() => baseFrame(doc), [doc]);
  const layout = useMemo(() => (seen ? layoutOf(doc, screen, frame, { measure, runtimeText }) : null), [doc, screen, frame, measure, runtimeText, seen]);
  const scale = width / frame.width;
  return (
    <span ref={box} className="me-thumb" style={{ width, height: Math.round(frame.height * scale) }} aria-hidden="true">
      {layout && (
        <span className="me-thumb-world" style={{ width: frame.width, height: frame.height, transform: `scale(${scale})` }}>
          <StaticScreen doc={doc} screen={screen} frame={frame} layout={layout} measure={measure} text={fileText} runtimeText={runtimeText} />
        </span>
      )}
    </span>
  );
}, sameThumb);

/** Editar uma tela não redesenha a miniatura das outras: só conta o que aparece nelas. */
function sameThumb(a: ThumbProps, b: ThumbProps): boolean {
  const parts = ['project', 'theme', 'assets', 'sets'] as const;
  return a.screen === b.screen && a.measure === b.measure && a.width === b.width && (a.doc === b.doc || (parts.every((p) => a.doc[p] === b.doc[p]) && a.doc.locales === b.doc.locales));
}
