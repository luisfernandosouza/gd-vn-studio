import { useT } from '../i18n';
import { SAFE_AREA, type Frame, type Rect } from './layout';
import { unionRect, type Guide, type Handle } from './snap';
import type { CanvasView } from './use-view';

export interface CanvasOverlayProps {
  frame: Frame;
  view: CanvasView;
  safeArea: boolean;
  outlines: Rect[];
  /** Grupo do item escolhido: aparece com uma etiqueta que o escolhe e o arrasta. */
  parent: { id: string; name: string; rect: Rect } | null;
  handles: readonly Handle[];
  guides: readonly Guide[];
  /** Traço de onde o item vai entrar na lista. */
  slot: Rect | null;
  marquee: Rect | null;
  readout: 'position' | 'size' | null;
}

/** Item menor que isto na janela só mostra as alças dos cantos: as do meio ficariam umas sobre as outras. */
const ROOM_FOR_MIDDLE = 36;

/** Contornos, alças, guias e medidas por cima da tela, em pixels da janela: não escalam com o zoom. */
export function CanvasOverlay({ frame, view, safeArea, outlines, parent, handles, guides, slot, marquee, readout }: CanvasOverlayProps) {
  const t = useT();
  const all = unionRect(outlines);
  const box = all && view.toStage(all);
  return (
    <div className="me-overlay" aria-hidden="true">
      {safeArea && <div className="me-safe" data-testid="safe-area" style={view.toStage({ x: frame.width * SAFE_AREA, y: frame.height * SAFE_AREA, w: frame.width * (1 - 2 * SAFE_AREA), h: frame.height * (1 - 2 * SAFE_AREA) })} />}
      {parent && (
        <div className="me-parent" style={view.toStage(parent.rect)}>
          <span className="me-parent-tag" data-parent={parent.id} title={t('studio/menu/select_parent', { id: parent.name })}>
            {parent.name}
          </span>
        </div>
      )}
      {outlines.length > 1 && outlines.map((r, i) => <div key={i} className="me-selection me-one" style={view.toStage(r)} />)}
      {guides.map((g) => (
        <div key={`${g.axis}${g.at}`} className={`me-guide me-guide-${g.axis}`} style={g.axis === 'x' ? { left: view.pan[0] + g.at * view.zoom } : { top: view.pan[1] + g.at * view.zoom }} />
      ))}
      {slot && <div className="me-slot" style={view.toStage(slot)} />}
      {marquee && <div className="me-marquee" style={view.toStage(marquee)} />}
      {all && box && (
        <div className="me-selection" style={box}>
          {handles
            .filter((h) => (h.x !== 0 && h.y !== 0) || (h.x === 0 ? box.width : box.height) >= ROOM_FOR_MIDDLE)
            .map((h) => (
              <span key={h.id} className="me-handle" data-handle={h.id} style={{ left: `${(h.x + 1) * 50}%`, top: `${(h.y + 1) * 50}%`, cursor: `${h.id}-resize` }} />
            ))}
          {readout && <span className="me-readout">{readout === 'size' ? `${Math.round(all.w)} × ${Math.round(all.h)}` : `${Math.round(all.x - frame.origin[0])}, ${Math.round(all.y - frame.origin[1])}`}</span>}
        </div>
      )}
    </div>
  );
}
