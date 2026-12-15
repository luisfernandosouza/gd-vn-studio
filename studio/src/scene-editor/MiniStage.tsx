import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import { useT } from '../i18n';
import { MediaImage } from '../media';
import { runCommand, setField } from './commands';
import { useEditor } from './context';
import type { Json, SceneNode } from './nodes';
import { POSITION_X, stageAt } from './stage';

/** Retângulo `[x, y, largura, altura]` (frações do palco) entre dois pontos de um arrasto, já dentro de [0, 1]. */
export function rectFromDrag(a: { x: number; y: number }, b: { x: number; y: number }): [number, number, number, number] {
  const c = (v: number): number => Math.min(1, Math.max(0, v));
  const x1 = c(Math.min(a.x, b.x));
  const y1 = c(Math.min(a.y, b.y));
  const x2 = c(Math.max(a.x, b.x));
  const y2 = c(Math.max(a.y, b.y));
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  return [r(x1), r(y1), r(x2 - x1), r(y2 - y1)];
}

const MIN_SIDE = 0.01;

type Area = { rect?: number[]; polygon?: number[][]; layer?: string; character?: string };

/**
 * Mini-palco (F5.5, #319): o cenário e os personagens que estão em cena no fim do passo selecionado, parados. Num passo
 * `interact` (F5.6, #320) as áreas dos hotspots aparecem desenhadas sobre a imagem, e arrastar com o mouse redesenha a do
 * hotspot escolhido, no lugar de digitar coordenadas (o campo "Área" continua disponível para quem usa só o teclado).
 */
export function MiniStage({ node }: { node: SceneNode }) {
  const t = useT();
  const ctx = useEditor();
  const nodes = useStore(ctx.store, (s) => (s.doc.scenes[ctx.sceneId]?.nodes ?? []) as SceneNode[]);
  const sets = useStore(ctx.store, (s) => s.doc.sets as Record<string, Json>);
  const stage = useMemo(() => stageAt(nodes, node.id, sets), [nodes, node.id, sets]);
  const pathOf = (id: string): string | undefined => ctx.assetInfo?.find((a) => a.id === id)?.path;
  const hotspots = node.type === 'interact' && Array.isArray(node.hotspots) ? (node.hotspots as (Json & { id: string })[]) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const target = hotspots.find((h) => h.id === picked) ?? hotspots[0];
  const frame = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);

  const point = (e: PointerEvent): { x: number; y: number } => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return { x: 0, y: 0 };
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  };
  const finish = (e: PointerEvent): void => {
    if (!drag || !target) return setDrag(null);
    const [x, y, w, h] = rectFromDrag(drag.from, point(e));
    setDrag(null);
    if (w < MIN_SIDE || h < MIN_SIDE) return;
    runCommand(ctx.store, setField, { sceneId: ctx.sceneId, nodeId: node.id, path: `/hotspots/@${target.id}/area`, value: { rect: [x, y, w, h] } });
  };
  const draft = drag ? rectFromDrag(drag.from, drag.to) : null;
  const name = (h: Json, i: number): string => String(h.label ?? '') || `${i + 1}`;

  return (
    <figure className="mini-stage">
      <figcaption>{t('studio/stage/title')}</figcaption>
      {hotspots.length > 0 && (
        <label className="mini-stage-pick">
          {t('studio/stage/hotspot')}
          <select value={target?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
            {hotspots.map((h, i) => (
              <option key={h.id} value={h.id}>
                {name(h, i)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div ref={frame} className="mini-stage-frame" role="img" aria-label={t('studio/stage/alt', { actors: stage.actors.length })}>
        {stage.background.length === 0 && <span className="mini-stage-empty">{t('studio/stage/no_background')}</span>}
        {stage.background.map((id) => {
          const path = pathOf(id);
          return path ? (
            <span key={id} className="mini-stage-layer">
              <MediaImage path={path} alt={id} fallback={<span className="mini-stage-missing">{id}</span>} />
            </span>
          ) : null;
        })}
        {stage.actors.map((a) => {
          const look = ctx.characterLooks?.[a.character];
          const expr = a.expression ?? look?.defaultExpression ?? look?.expressions[0];
          const sprite = expr ? look?.sprites[expr] : undefined;
          const path = sprite ? pathOf(sprite) : undefined;
          const display = ctx.characters.find((c) => c.id === a.character)?.name ?? a.character;
          return (
            <span key={a.character} className="mini-stage-actor" style={{ left: `${POSITION_X[a.position] * 100}%` }} title={display}>
              {path ? <MediaImage path={path} alt={display} fallback={<span className="mini-stage-tag">{display}</span>} /> : <span className="mini-stage-tag">{display}</span>}
            </span>
          );
        })}
        {hotspots.length > 0 && (
          <svg
            className="mini-stage-areas"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            aria-hidden="true"
            onPointerDown={(e) => {
              if (!target) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              const p = point(e);
              setDrag({ from: p, to: p });
            }}
            onPointerMove={(e) => drag && setDrag({ from: drag.from, to: point(e) })}
            onPointerUp={finish}
            onPointerCancel={() => setDrag(null)}
          >
            {hotspots.map((h) => {
              const area = (h.area ?? {}) as Area;
              const on = h.id === target?.id;
              const cls = on ? 'mini-area mini-area-on' : 'mini-area';
              if (area.rect && area.rect.length === 4) {
                const [x, y, w, hh] = area.rect as [number, number, number, number];
                return <rect key={h.id} className={cls} data-hotspot={h.id} x={x} y={y} width={w} height={hh} vectorEffect="non-scaling-stroke" onPointerDown={(e) => { e.stopPropagation(); setPicked(h.id); }} />;
              }
              if (area.polygon) return <polygon key={h.id} className={cls} data-hotspot={h.id} points={area.polygon.map((p) => p.join(',')).join(' ')} vectorEffect="non-scaling-stroke" onPointerDown={(e) => { e.stopPropagation(); setPicked(h.id); }} />;
              return null;
            })}
            {draft && <rect className="mini-area mini-area-draft" x={draft[0]} y={draft[1]} width={draft[2]} height={draft[3]} vectorEffect="non-scaling-stroke" />}
          </svg>
        )}
      </div>
      {hotspots.length > 0 && <p className="mini-stage-help">{t('studio/stage/draw_help')}</p>}
    </figure>
  );
}
