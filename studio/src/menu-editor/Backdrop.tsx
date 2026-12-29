import type { LogicalDocument } from '../document';
import { AssetImage } from './ElementView';
import { layerRect, type Frame, type Rect } from './layout';
import type { Measure } from './measure';
import { setsOf, type Json } from './model';

/**
 * Fundo da tela como o runtime o põe (`vn_ui_screen.gd`, `vn_set_view.gd`): `background` cobre a janela toda; sem ele,
 * as camadas do cenário, na ordem de `z`. Camada sem `position` cobre a janela com a sobra do parallax; com ela, fica no
 * tamanho original vezes `scale`.
 */
export function Backdrop({ doc, screen, frame, measure, stream, states }: { doc: LogicalDocument; screen: Json; frame: Frame; measure: Measure; stream: boolean; states?: Record<string, string> }) {
  if (typeof screen.background === 'string' && screen.background) {
    return (
      <div className="me-set" aria-hidden="true">
        <div className="me-layer me-cover" style={{ inset: 0 }}>
          <AssetImage doc={doc} assetId={screen.background} stream={stream} />
        </div>
      </div>
    );
  }
  const set = typeof screen.set === 'string' ? setsOf(doc).find((s) => s.id === screen.set) : undefined;
  if (!set) return null;
  const layers = ((set.layers ?? []) as Json[]).slice().sort((a, b) => Number(a.z ?? 0) - Number(b.z ?? 0));
  return (
    <div className="me-set" aria-hidden="true">
      {layers.map((layer) => {
        const id = String(layer.id);
        const state = ((layer.states ?? {}) as Record<string, Json>)[states?.[`set:${id}`] ?? ''] ?? {};
        if (state.visible === false) return null;
        const asset = String(state.asset ?? layer.asset ?? '');
        const opacity = Number(state.opacity ?? layer.opacity ?? 1);
        return (
          <div key={id} className={Array.isArray(layer.position) ? 'me-layer' : 'me-layer me-cover'} data-layer={id} style={{ opacity, ...boxOf(layerRect(layer, frame, measure, asset)) }}>
            <AssetImage doc={doc} assetId={asset} stream={stream} />
          </div>
        );
      })}
    </div>
  );
}

const boxOf = (r: Rect): { left: number; top: number; width: number; height: number } => ({ left: r.x, top: r.y, width: r.w, height: r.h });
