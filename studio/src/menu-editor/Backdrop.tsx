import type { CSSProperties } from 'react';
import type { LogicalDocument } from '../document';
import { AssetImage } from './ElementView';
import type { Frame } from './layout';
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
          <div key={id} className={Array.isArray(layer.position) ? 'me-layer' : 'me-layer me-cover'} data-layer={id} style={{ opacity, ...layerBox(layer, asset, frame, measure) }}>
            <AssetImage doc={doc} assetId={asset} stream={stream} />
          </div>
        );
      })}
    </div>
  );
}

function layerBox(layer: Json, asset: string, frame: Frame, measure: Measure): CSSProperties {
  if (!Array.isArray(layer.position)) {
    const margin = Number(layer.parallax ?? 0);
    const x = -margin * frame.base[0];
    const y = -margin * frame.base[1];
    return { left: x, top: y, width: frame.width - 2 * x, height: frame.height - 2 * y };
  }
  const [px, py] = layer.position as [number, number];
  const [vx, vy] = (layer.pivot ?? [0.5, 0.5]) as [number, number];
  const scale = Number(layer.scale ?? 1);
  const [w, h] = (measure.image(asset) ?? [320, 180]).map((v) => v * scale) as [number, number];
  return { left: frame.origin[0] + px * frame.base[0] - vx * w, top: frame.origin[1] + py * frame.base[1] - vy * h, width: w, height: h };
}
