import { useState } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { CheckField, SelectField } from '../settings/fields';
import { ActionBuilder } from './ActionBuilder';
import { setOwnerName } from './layers';
import { baseFrame, positionFor, type Rect } from './layout';
import { deleteSet, removeLayerState, screensOf, setLayerField, setLayerState, setSetField, setSetHotspotField, type Json } from './model';
import { elementName, screenName, setName } from './names';
import { HotspotArea, ItemHead, Section } from './inspector-parts';
import type { Sections } from './sections';
import type { ScreenActions } from './screen-actions';
import { spotId } from './set-target';
import { AssetField, Draft, DraftNumber } from './shared';
import type { Run } from './use-doc';

const CURSORS = ['default', 'look', 'talk', 'use', 'walk'];
const HIGHLIGHTS = ['none', 'outline', 'glow', 'tint'];
const ANIMATIONS = ['float', 'pulse', 'rotate', 'blink'];

interface SetInspectorProps {
  doc: LogicalDocument;
  set: Json;
  /** Item escolhido, como ele está na área de edição. */
  item: Json | null;
  run: Run;
  actions: ScreenActions | null;
  rects: ReadonlyMap<string, Rect>;
  locked: boolean;
  sections: Sections;
  states: Record<string, string>;
  onState: (layer: string, state: string) => void;
  onDeleted: () => void;
}

/** Propriedades do cenário em edição, da camada ou da área clicável escolhida (UI Spec §5.1). */
export function SetInspector(props: SetInspectorProps) {
  const { item } = props;
  if (!item) return <SetForm {...props} />;
  return item.type === 'layer' ? <LayerForm key={String(item.id)} {...props} item={item} /> : <SpotForm key={String(item.id)} {...props} item={item} />;
}

function SetForm({ doc, set, run, onDeleted }: SetInspectorProps) {
  const t = useT();
  const setId = String(set.id);
  const users = screensOf(doc).filter((s) => s.set === setId);
  return (
    <div role="group" aria-label={t('studio/menu/set_aria', { id: setName(set) })}>
      <h3>{t('studio/menu/set_aria', { id: setName(set) })}</h3>
      <p className="ps-desc">{t('studio/menu/set_hint')}</p>
      <Draft label={t('studio/menu/set_name')} value={setName(set)} onCommit={(v) => run(setOwnerName, { section: 'sets', id: setId, name: v.trim().slice(0, 80) || undefined })} />
      <Draft label={t('studio/menu/description')} value={String(set.description ?? '')} multiline onCommit={(v) => run(setSetField, { setId, field: 'description', value: v || undefined })} />
      <p className="ps-desc">{users.length ? t('studio/menu/set_used', { list: users.map((s) => screenName(s, t)).join(', ') }) : t('studio/menu/set_unused')}</p>
      <p className="ps-desc">{t('studio/menu/file_name', { id: setId })}</p>
      <button type="button" className="me-danger" onClick={() => run(deleteSet, { id: setId }) && onDeleted()}>
        {t('studio/menu/delete_set')}
      </button>
    </div>
  );
}

function LayerForm({ doc, set, item, run, actions, rects, locked, sections, states, onState }: SetInspectorProps & { item: Json }) {
  const t = useT();
  const setId = String(set.id);
  const id = String(item.id);
  const rect = rects.get(id);
  const placed = Array.isArray(item.position);
  const f = (field: string, value: unknown) => run(setLayerField, { setId, layerId: id, field, value });
  const own = Object.entries((item.states ?? {}) as Record<string, Json>);
  const moveTo = (x: number, y: number): void => {
    if (rect) f('position', positionFor(item, { ...rect, x, y }, baseFrame(doc)).map((n) => Number(Math.min(1, Math.max(0, n)).toFixed(5))));
  };
  return (
    <div className="me-element" role="group" aria-label={t('studio/menu/layer_aria', { id: elementName(item, t) })}>
      <ItemHead item={item} type={t('studio/menu/el_layer')} actions={actions} locked={locked} />
      <Section id="content" title={t('studio/menu/sec_content')} sections={sections}>
        <AssetField doc={doc} label={t('studio/menu/image')} value={String(item.asset ?? '')} kind="image" onChange={(v) => v && f('asset', v)} />
        <DraftNumber label={t('studio/menu/opacity')} value={Math.round(Number(item.opacity ?? 1) * 100)} min={0} max={100} onCommit={(v) => f('opacity', v === undefined || v >= 100 ? undefined : Math.max(0, v) / 100)} />
      </Section>
      <Section id="place" title={t('studio/menu/sec_place')} sections={sections} disabled={locked}>
        <CheckField label={t('studio/menu/cover')} checked={!placed} onChange={(on) => f('position', on ? undefined : [0.5, 0.5])} />
        {placed && (
          <>
            <div className="me-pair">
              <DraftNumber label={t('studio/menu/pos_x')} value={rect ? Math.round(rect.x) : undefined} onCommit={(v) => v !== undefined && rect && moveTo(v, rect.y)} />
              <DraftNumber label={t('studio/menu/pos_y')} value={rect ? Math.round(rect.y) : undefined} onCommit={(v) => v !== undefined && rect && moveTo(rect.x, v)} />
            </div>
            <DraftNumber label={t('studio/menu/scale')} value={Number((Number(item.scale ?? 1) * 100).toFixed(2))} min={1} max={1000} onCommit={(v) => f('scale', v === undefined || v === 100 ? undefined : Math.min(10, Math.max(0.01, v / 100)))} />
          </>
        )}
      </Section>
      <Section id="states" title={t('studio/menu/sec_states')} sections={sections}>
        <p className="ps-desc">{t('studio/menu/states_note')}</p>
        {own.length > 0 && <SelectField label={t('studio/menu/state_shown')} value={states[id] ?? 'default'} options={[{ value: 'default', label: t('studio/menu/state_default') }, ...own.map(([s]) => ({ value: s, label: s }))]} onChange={(s) => onState(id, s)} />}
        <ul className="me-states">
          {own.map(([state, value]) => (
            <li key={state}>
              <AssetField doc={doc} label={t('studio/menu/state_img', { state })} value={String(value.asset ?? '')} kind="image" onChange={(v) => run(setLayerState, { setId, layerId: id, state, value: v ? { ...value, asset: v } : Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'asset')) })} />
              <button type="button" onClick={() => run(removeLayerState, { setId, layerId: id, state })}>
                {t('studio/menu/remove_state', { state, id })}
              </button>
            </li>
          ))}
        </ul>
        <NewState doc={doc} onAdd={(state, asset) => run(setLayerState, { setId, layerId: id, state, value: { asset } }) && (onState(id, state), true)} />
      </Section>
      <Section id="motion" title={t('studio/menu/sec_motion')} sections={sections}>
        <SelectField
          label={t('studio/menu/animation')}
          value={String((item.animation as Json | undefined)?.kind ?? '')}
          options={[{ value: '', label: t('studio/menu/no_anim') }, ...ANIMATIONS.map((k) => ({ value: k, label: t(`studio/menu/an_${k}`) }))]}
          onChange={(v) => f('animation', v ? { kind: v, amount: 6, duration: 4, loop: true } : undefined)}
        />
        <DraftNumber label={t('studio/menu/parallax')} value={typeof item.parallax === 'number' ? Number((item.parallax * 100).toFixed(2)) : undefined} placeholder="0" step={0.5} min={0} max={20} onCommit={(v) => f('parallax', v ? Math.min(0.2, Math.max(0, v / 100)) : undefined)} />
      </Section>
    </div>
  );
}

function NewState({ doc, onAdd }: { doc: LogicalDocument; onAdd: (state: string, asset: string) => boolean }) {
  const t = useT();
  const [state, setState] = useState('');
  const [asset, setAsset] = useState('');
  return (
    <fieldset className="ps-section">
      <legend>{t('studio/menu/new_state')}</legend>
      <Draft label={t('studio/menu/state_name')} value={state} onInput={setState} onCommit={setState} />
      <AssetField doc={doc} label={t('studio/menu/image')} value={asset} kind="image" onChange={(v) => setAsset(v ?? '')} />
      <button type="button" disabled={!state || !asset} onClick={() => onAdd(state, asset) && (setState(''), setAsset(''))}>
        {t('studio/menu/add_state')}
      </button>
    </fieldset>
  );
}

function SpotForm({ doc, set, item, run, actions, locked, sections }: SetInspectorProps & { item: Json }) {
  const t = useT();
  const setId = String(set.id);
  const id = spotId(String(item.id));
  const f = (field: string, value: unknown) => run(setSetHotspotField, { setId, hotspotId: id, field, value });
  const area = (item.area ?? {}) as Json;
  const layers = (set.layers ?? []) as Json[];
  const owner = { kind: 'hotspot' as const, setId, hotspotId: id };
  return (
    <div className="me-element" role="group" aria-label={t('studio/menu/hotspot_aria', { id: elementName(item, t) })}>
      <ItemHead item={item} type={t('studio/menu/el_hotspot')} actions={actions} locked={locked} />
      <Section id="content" title={t('studio/menu/sec_content')} sections={sections}>
        <Draft label={t('studio/menu/area_name')} value={String(item.label ?? '')} onCommit={(v) => f('label', v || undefined)} />
        <SelectField label={t('studio/menu/cursor')} value={String(item.cursor ?? 'default')} options={CURSORS.map((c) => ({ value: c, label: t(`studio/menu/cur_${c}`) }))} onChange={(v) => f('cursor', v === 'default' ? undefined : v)} />
        <SelectField label={t('studio/menu/highlight')} value={String(item.highlight ?? 'none')} options={HIGHLIGHTS.map((c) => ({ value: c, label: t(`studio/menu/hl_${c}`) }))} onChange={(v) => f('highlight', v === 'none' ? undefined : v)} />
      </Section>
      <Section id="place" title={t('studio/menu/sec_place')} sections={sections} disabled={locked}>
        {!Array.isArray(area.polygon) && (
          <SelectField
            label={t('studio/menu/area_shape')}
            value={String(area.layer ?? '')}
            options={[{ value: '', label: t('studio/menu/rect') }, ...layers.map((l) => ({ value: String(l.id), label: t('studio/menu/layer_pixels', { id: elementName({ ...l, type: 'layer' }, t) }) }))]}
            onChange={(v) => f('area', v ? { layer: v } : { rect: [0.4, 0.4, 0.2, 0.2] })}
          />
        )}
        {!area.layer && <HotspotArea element={item} base={baseFrame(doc).base} onChange={(a) => f('area', a)} />}
      </Section>
      <Section id="actions" title={t('studio/menu/sec_actions')} sections={sections}>
        {(['on_press', 'on_hover', 'on_release'] as const).map((list) => (
          <ActionBuilder key={list} doc={doc} owner={owner} list={list} run={run} screen={null} cosmeticOnly />
        ))}
      </Section>
    </div>
  );
}
