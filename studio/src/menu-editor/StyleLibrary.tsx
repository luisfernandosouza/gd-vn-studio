import { useState } from 'react';
import type { LogicalDocument } from '../document';
import classicTheme from '../../../docs/specs/presets/classic/theme.json';
import { useT } from '../i18n';
import { SelectField } from '../settings/fields';
import { MIN_CONTRAST } from '../settings/contrast';
import type { ViewState } from './view-state';
import { styleContrast } from './checks';
import { deleteThemeStyle, setElementField, setStyleField, setThemeStyle, themeStylesOf, type Json } from './model';
import { Draft, DraftNumber } from './shared';
import type { Run } from './use-doc';

const PRESET_STYLES = Object.keys(((classicTheme as Record<string, unknown>).styles ?? {}) as Record<string, unknown>);
const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/**
 * Biblioteca de estilos do tema (UI Spec §7.1, §9): lista os estilos do preset e do projeto, aplica um
 * ao elemento selecionado com um clique, cria estilos novos a partir de outro e ajusta as cores do
 * estado escolhido no canvas.
 */
export function StyleLibrary({ doc, run, state, selectedElement, screenId }: { doc: LogicalDocument; run: Run; state: ViewState; selectedElement: Json | null; screenId: string }) {
  const t = useT();
  const own = themeStylesOf(doc);
  const names = [...new Set([...PRESET_STYLES, ...Object.keys(own)])];
  const [name, setName] = useState('');
  const [base, setBase] = useState('button');
  const [editing, setEditing] = useState<string | null>(null);
  const clickable = selectedElement && (selectedElement.type === 'button' || selectedElement.type === 'label');
  const nameError = name && !/^[a-z][a-z0-9_]{0,63}$/.test(name) ? t('studio/menu/style_name_err') : name && names.includes(name) ? t('studio/menu/style_exists') : null;

  return (
    <fieldset className="ps-section" aria-label={t('studio/menu/style_lib')}>
      <legend>{t('studio/menu/theme_styles')}</legend>
      <ul className="me-styles">
        {names.map((n) => {
          const bad = styleContrast(doc, n).filter((c) => c.ratio < MIN_CONTRAST);
          return (
            <li key={n}>
              <strong>{n}</strong>
              {n in own ? '' : ` ${t('studio/menu/preset')}`}
              {bad.length > 0 && <span className="ps-warn"> {t('studio/menu/low_contrast')}</span>}{' '}
              <button type="button" disabled={!clickable} onClick={() => run(setElementField, { screenId, elementId: String(selectedElement?.id), field: 'style', value: n === 'button' ? undefined : n })}>
                {t('studio/menu/apply_n', { name: n })}
              </button>
              {n in own && (
                <>
                  <button type="button" onClick={() => setEditing(editing === n ? null : n)}>
                    {t('studio/menu/edit_n', { name: n })}
                  </button>
                  <button type="button" onClick={() => run(deleteThemeStyle, { name: n })}>
                    {t('studio/menu/delete_n', { name: n })}
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {!clickable && <small>{t('studio/menu/select_to_style')}</small>}
      <div className="ps-inline">
        <Draft label={t('studio/menu/new_style')} value={name} error={nameError} onInput={setName} onCommit={setName} />
        <SelectField label={t('studio/menu/based_on')} value={base} options={names.map((n) => ({ value: n, label: n }))} onChange={setBase} />
        <button type="button" disabled={!name || !!nameError} onClick={() => run(setThemeStyle, { name, style: { extends: base } }) && (setEditing(name), setName(''))}>
          {t('studio/menu/create_style')}
        </button>
      </div>
      {editing && own[editing] && <StyleForm key={editing} name={editing} style={own[editing]!} state={state} run={run} />}
    </fieldset>
  );
}

function StyleForm({ name, style, state, run }: { name: string; style: Json; state: ViewState; run: Run }) {
  const t = useT();
  const colorOf = (group: 'fill' | 'border' | 'text_color'): string => (((style[group] ?? {}) as Record<string, string>)[state] ?? '');
  const setColor = (group: 'fill' | 'border' | 'text_color', value: string) => {
    if (value && !COLOR.test(value)) return;
    const next = { ...((style[group] ?? {}) as Record<string, string>) };
    if (value) next[state] = value;
    else delete next[state];
    run(setStyleField, { name, field: group, value: Object.keys(next).length ? next : undefined });
  };
  const hover = (style.hover ?? {}) as Json;
  return (
    <div className="me-style-form" role="group" aria-label={t('studio/menu/style_aria', { name })}>
      <p className="ps-desc">{t('studio/menu/state_colors', { state })}</p>
      <SelectField label={t('studio/menu/shape')} value={String(style.shape ?? '')} options={[{ value: '', label: t('studio/menu/inherited') }, ...['rect', 'rounded', 'pill', 'circle'].map((s) => ({ value: s, label: s }))]} onChange={(v) => run(setStyleField, { name, field: 'shape', value: v || undefined })} />
      <Draft label={t('studio/menu/fill_color')} value={colorOf('fill')} onCommit={(v) => setColor('fill', v)} />
      <Draft label={t('studio/menu/border_color')} value={colorOf('border')} onCommit={(v) => setColor('border', v)} />
      <Draft label={t('studio/menu/text_color')} value={colorOf('text_color')} onCommit={(v) => setColor('text_color', v)} />
      <DraftNumber label={t('studio/menu/font_size')} value={typeof style.font_size === 'number' ? style.font_size : undefined} min={8} max={200} onCommit={(v) => run(setStyleField, { name, field: 'font_size', value: v })} />
      <DraftNumber label={t('studio/menu/hover_scale')} value={typeof hover.scale === 'number' ? hover.scale : undefined} step={0.01} onCommit={(v) => run(setStyleField, { name, field: 'hover', value: v === undefined ? undefined : { ...hover, scale: v, duration: hover.duration ?? 0.12 } })} />
      <Draft label={t('studio/menu/state_image')} value={String(((style.image ?? {}) as Record<string, string>)[state] ?? '')} list="me-assets" hint={t('studio/menu/state_image_hint')} onCommit={(v) => {
        const next = { ...((style.image ?? {}) as Record<string, string>) };
        if (v) next[state] = v;
        else delete next[state];
        run(setStyleField, { name, field: 'image', value: Object.keys(next).length ? next : undefined });
      }} />
    </div>
  );
}
