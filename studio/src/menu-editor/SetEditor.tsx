import { useState } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { SelectField } from '../settings/fields';
import { ActionBuilder } from './ActionBuilder';
import {
  addLayer,
  addSetHotspot,
  createSet,
  deleteSet,
  removeLayer,
  removeLayerState,
  removeSetHotspot,
  setLayerField,
  setLayerState,
  setSetField,
  setSetHotspotField,
  setsOf,
  type Json,
} from './model';
import { Draft, DraftNumber } from './shared';
import type { Run } from './use-doc';

const CURSORS = ['default', 'look', 'talk', 'use', 'walk'];
const HIGHLIGHTS = ['none', 'outline', 'glow', 'tint'];

/** Editor de cenários compostos (UI Spec §5.1): camadas com estados, parallax e hotspots cosméticos. */
export function SetEditor({ doc, run, selectedSet, onSelect }: { doc: LogicalDocument; run: Run; selectedSet: string | null; onSelect: (id: string | null) => void }) {
  const t = useT();
  const sets = setsOf(doc);
  const [newId, setNewId] = useState('');
  const [newAsset, setNewAsset] = useState('');
  const set = selectedSet ? doc.sets[selectedSet] : undefined;
  return (
    <div className="me-body me-sets">
      <aside className="me-side">
        <ul className="cm-list" aria-label={t('studio/menu/sets_list')}>
          {sets.map((s) => (
            <li key={String(s.id)}>
              <button type="button" aria-pressed={s.id === selectedSet} onClick={() => onSelect(String(s.id))}>
                {String(s.id)}
              </button>
            </li>
          ))}
          {!sets.length && <li className="ps-desc">{t('studio/menu/no_sets')}</li>}
        </ul>
        <fieldset className="ps-section">
          <legend>{t('studio/menu/new_set')}</legend>
          <Draft label={t('studio/menu/set_name')} value={newId} onInput={setNewId} onCommit={setNewId} />
          <Draft label={t('studio/menu/set_first_img')} value={newAsset} list="me-assets" onInput={setNewAsset} onCommit={setNewAsset} />
          <button type="button" disabled={!newId || !newAsset} onClick={() => run(createSet, { id: newId, firstLayer: { id: 'bg', asset: newAsset } }) && (onSelect(newId), setNewId(''), setNewAsset(''))}>
            {t('studio/menu/create_set')}
          </button>
        </fieldset>
      </aside>
      {set && selectedSet ? <SetForm key={selectedSet} doc={doc} set={set} run={run} onDeleted={() => onSelect(null)} /> : <p className="ps-desc">{t('studio/menu/pick_set')}</p>}
    </div>
  );
}

function SetForm({ doc, set, run, onDeleted }: { doc: LogicalDocument; set: Json; run: Run; onDeleted: () => void }) {
  const t = useT();
  const setId = String(set.id);
  const layers = (set.layers ?? []) as Json[];
  const hotspots = (set.hotspots ?? []) as Json[];
  const [layerId, setLayerId] = useState('');
  const [layerAsset, setLayerAsset] = useState('');
  const [spotId, setSpotId] = useState('');
  return (
    <div className="me-main" role="group" aria-label={t('studio/menu/set_aria', { id: setId })}>
      <h3>{t('studio/menu/set_aria', { id: setId })}</h3>
      <Draft label={t('studio/menu/description')} value={String(set.description ?? '')} onCommit={(v) => run(setSetField, { setId, field: 'description', value: v || undefined })} />

      <fieldset className="ps-section">
        <legend>{t('studio/menu/layers')}</legend>
        {layers.map((l) => {
          const id = String(l.id);
          const pos = l.position as [number, number] | undefined;
          const states = Object.entries((l.states ?? {}) as Record<string, Json>);
          const f = (field: string, value: unknown) => run(setLayerField, { setId, layerId: id, field, value });
          return (
            <div key={id} className="me-layer-form" role="group" aria-label={t('studio/menu/layer_aria', { id: id })}>
              <strong>{id}</strong>
              <Draft label={t('studio/menu/img_of', { id: id })} value={String(l.asset ?? '')} list="me-assets" onCommit={(v) => v && f('asset', v)} />
              <div className="ps-inline">
                <DraftNumber label={t('studio/menu/x_of', { id: id })} value={pos?.[0]} step={0.01} min={0} max={1} onCommit={(v) => f('position', v === undefined ? undefined : [v, pos?.[1] ?? 0.5])} />
                <DraftNumber label={t('studio/menu/y_of', { id: id })} value={pos?.[1]} step={0.01} min={0} max={1} onCommit={(v) => f('position', v === undefined ? undefined : [pos?.[0] ?? 0.5, v])} />
                <DraftNumber label={t('studio/menu/parallax_of', { id: id })} value={typeof l.parallax === 'number' ? l.parallax : undefined} step={0.01} min={0} max={0.2} onCommit={(v) => f('parallax', v)} />
              </div>
              <SelectField
                label={t('studio/menu/anim_of', { id: id })}
                value={String((l.animation as Json | undefined)?.kind ?? '')}
                options={[{ value: '', label: t('studio/menu/none_paren') }, ...['float', 'pulse', 'rotate', 'blink'].map((k) => ({ value: k, label: k }))]}
                onChange={(v) => f('animation', v ? { kind: v, amount: 6, duration: 4, loop: true } : undefined)}
              />
              <ul className="me-states">
                {states.map(([state, value]) => (
                  <li key={state}>
                    {t('studio/menu/state_word')} <strong>{state}</strong>: {String(value.asset ?? t('studio/menu/no_img_swap'))}{' '}
                    <button type="button" onClick={() => run(removeLayerState, { setId, layerId: id, state })}>
                      {t('studio/menu/remove_state', { state: state, id: id })}
                    </button>
                  </li>
                ))}
              </ul>
              <NewState onAdd={(state, asset) => run(setLayerState, { setId, layerId: id, state, value: { asset } })} layerId={id} />
              <button type="button" onClick={() => run(removeLayer, { setId, layerId: id })}>
                {t('studio/menu/remove_layer', { id: id })}
              </button>
            </div>
          );
        })}
        <div className="ps-inline">
          <Draft label={t('studio/menu/new_layer')} value={layerId} onInput={setLayerId} onCommit={setLayerId} />
          <Draft label={t('studio/menu/new_layer_img')} value={layerAsset} list="me-assets" onInput={setLayerAsset} onCommit={setLayerAsset} />
          <button type="button" disabled={!layerId || !layerAsset} onClick={() => run(addLayer, { setId, layer: { id: layerId, asset: layerAsset } }) && (setLayerId(''), setLayerAsset(''))}>
            {t('studio/menu/add_layer')}
          </button>
        </div>
      </fieldset>

      <fieldset className="ps-section">
        <legend>{t('studio/menu/hotspots_cos')}</legend>
        {hotspots.map((h) => {
          const id = String(h.id);
          const f = (field: string, value: unknown) => run(setSetHotspotField, { setId, hotspotId: id, field, value });
          const area = (h.area ?? {}) as Json;
          return (
            <div key={id} className="me-hotspot-form" role="group" aria-label={t('studio/menu/hotspot_aria', { id: id })}>
              <strong>{id}</strong>
              <Draft label={t('studio/menu/name_of', { id: id })} value={String(h.label ?? '')} onCommit={(v) => f('label', v || undefined)} />
              <SelectField label={t('studio/menu/area_of', { id: id })} value={String(area.layer ?? '')} options={[{ value: '', label: t('studio/menu/rect') }, ...layers.map((l) => ({ value: String(l.id), label: t('studio/menu/layer_pixels', { id: String(l.id) }) }))]} onChange={(v) => f('area', v ? { layer: v } : { rect: [0.4, 0.4, 0.2, 0.2] })} />
              <SelectField label={t('studio/menu/cursor_of', { id: id })} value={String(h.cursor ?? 'default')} options={CURSORS.map((c) => ({ value: c, label: c }))} onChange={(v) => f('cursor', v === 'default' ? undefined : v)} />
              <SelectField label={t('studio/menu/highlight_of', { id: id })} value={String(h.highlight ?? 'none')} options={HIGHLIGHTS.map((c) => ({ value: c, label: c }))} onChange={(v) => f('highlight', v === 'none' ? undefined : v)} />
              <ActionBuilder doc={doc} owner={{ kind: 'hotspot', setId, hotspotId: id }} list="on_press" run={run} screen={null} cosmeticOnly />
              <ActionBuilder doc={doc} owner={{ kind: 'hotspot', setId, hotspotId: id }} list="on_hover" run={run} screen={null} cosmeticOnly />
              <button type="button" onClick={() => run(removeSetHotspot, { setId, hotspotId: id })}>
                {t('studio/menu/remove_hotspot', { id: id })}
              </button>
            </div>
          );
        })}
        <div className="ps-inline">
          <Draft label={t('studio/menu/new_hotspot')} value={spotId} onInput={setSpotId} onCommit={setSpotId} />
          <button type="button" disabled={!spotId} onClick={() => run(addSetHotspot, { setId, hotspot: { id: spotId, area: layers[0] ? { layer: String(layers[0].id) } : { rect: [0.4, 0.4, 0.2, 0.2] } } }) && setSpotId('')}>
            {t('studio/menu/add_hotspot')}
          </button>
        </div>
      </fieldset>
      <button type="button" onClick={() => run(deleteSet, { id: setId }) && onDeleted()}>
        {t('studio/menu/delete_set')}
      </button>
    </div>
  );
}

function NewState({ layerId, onAdd }: { layerId: string; onAdd: (state: string, asset: string) => boolean }) {
  const t = useT();
  const [state, setState] = useState('');
  const [asset, setAsset] = useState('');
  return (
    <div className="ps-inline">
      <Draft label={t('studio/menu/new_state_of', { id: layerId })} value={state} onInput={setState} onCommit={setState} />
      <Draft label={t('studio/menu/state_img_of', { id: layerId })} value={asset} list="me-assets" onInput={setAsset} onCommit={setAsset} />
      <button type="button" disabled={!state || !asset} onClick={() => onAdd(state, asset) && (setState(''), setAsset(''))}>
        {t('studio/menu/add_state_to', { id: layerId })}
      </button>
    </div>
  );
}
