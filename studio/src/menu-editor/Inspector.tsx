import { useState, type ReactNode } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { SelectField } from '../settings/fields';
import { ActionBuilder } from './ActionBuilder';
import { SETTINGS } from './actions';
import { baseFrame, positionFor, type Rect } from './layout';
import { deleteElement, deleteScreen, reorderElement, setElementField, setScreenField, setsOf, walkElements, type ElementRef, type Json } from './model';
import type { ScreenActions } from './screen-actions';
import { AssetField, Draft, DraftNumber } from './shared';
import { StyleLibrary } from './StyleLibrary';
import { gameTheme } from './theme-style';
import type { Run } from './use-doc';
import type { ViewState } from './view-state';

export interface InspectorProps {
  doc: LogicalDocument;
  screen: Json;
  run: Run;
  selected: ElementRef | null;
  /** Quantos itens estão escolhidos na tela. */
  count: number;
  actions: ScreenActions | null;
  /** Retângulos na área base, onde valem os números do inspetor. */
  rects: Map<string, Rect>;
  viewState: ViewState;
  onSelect: (id: string | null) => void;
  onScreenDeleted: () => void;
}

/** Uma seção que abre e fecha; o que o autor abriu continua aberto ao trocar de item. */
function Section({ id, title, open, onToggle, children }: { id: string; title: string; open: Record<string, boolean>; onToggle: (id: string, on: boolean) => void; children: ReactNode }) {
  return (
    <details className="me-section" open={open[id] ?? false} onToggle={(e) => e.currentTarget.open !== (open[id] ?? false) && onToggle(id, e.currentTarget.open)}>
      <summary>{title}</summary>
      <div className="me-section-body">{children}</div>
    </details>
  );
}

/** Coluna da direita: só as propriedades do que está selecionado, ou as da tela quando não há seleção. */
export function Inspector(props: InspectorProps) {
  const t = useT();
  const [open, setOpen] = useState<Record<string, boolean>>({ content: true, place: true, look: true, actions: true, screen: true });
  const section = (id: string, title: string, children: ReactNode): ReactNode => (
    <Section id={id} title={title} open={open} onToggle={(k, on) => setOpen((o) => ({ ...o, [k]: on }))}>
      {children}
    </Section>
  );
  return (
    <aside className="me-inspector" aria-label={t('studio/menu/properties')}>
      {props.count > 1 && props.actions ? <ManyForm count={props.count} actions={props.actions} /> : props.selected ? <ElementForm key={`${String(props.screen.id)}/${String(props.selected.element.id)}`} {...props} selected={props.selected} section={section} /> : <ScreenForm {...props} section={section} />}
    </aside>
  );
}

/** Vários itens escolhidos: o que vale para todos. */
function ManyForm({ count, actions }: { count: number; actions: ScreenActions }) {
  const t = useT();
  return (
    <div className="me-element-actions" role="group" aria-label={t('studio/menu/many', { count })}>
      <h3>{t('studio/menu/many', { count })}</h3>
      <p className="ps-desc">{t('studio/menu/many_note')}</p>
      <button type="button" onClick={actions.duplicate}>
        {t('studio/scenes/duplicate')}
      </button>
      {actions.release && (
        <button type="button" onClick={actions.release}>
          {t('studio/menu/take_out')}
        </button>
      )}
      <button type="button" className="me-danger" onClick={actions.remove}>
        {t('studio/menu/delete')}
      </button>
    </div>
  );
}

type SectionOf = (id: string, title: string, children: ReactNode) => ReactNode;

function ScreenForm({ doc, screen, run, viewState, onScreenDeleted, section }: InspectorProps & { section: SectionOf }) {
  const t = useT();
  const id = String(screen.id);
  const sets = setsOf(doc).map((s) => ({ value: String(s.id), label: String(s.id) }));
  const field = (f: 'set' | 'background' | 'music' | 'focus_start', v: string | undefined) => run(setScreenField, { screenId: id, field: f, value: v || undefined });
  const elements: { value: string; label: string }[] = [];
  walkElements(screen, ({ element }) => elements.push({ value: String(element.id), label: String(element.id) }));
  return (
    <div role="group" aria-label={t('studio/menu/screen_aria', { id })}>
      <h3>{t('studio/menu/screen_aria', { id })}</h3>
      <p className="ps-desc">{t('studio/menu/nothing_selected')}</p>
      {section(
        'screen',
        t('studio/menu/sec_screen'),
        <>
          <SelectField label={t('studio/menu/bg_set')} value={String(screen.set ?? '')} options={[{ value: '', label: t('studio/menu/none_m') }, ...sets]} onChange={(v) => field('set', v)} />
          <AssetField doc={doc} label={t('studio/menu/bg_image')} value={String(screen.background ?? '')} kind="image" onChange={(v) => field('background', v)} />
          {Boolean(screen.set && screen.background) && <small className="ps-desc">{t('studio/menu/bg_both')}</small>}
          <AssetField doc={doc} label={t('studio/menu/music')} value={String(screen.music ?? '')} kind="music" onChange={(v) => field('music', v)} />
          <SelectField label={t('studio/menu/focus_start')} value={String(screen.focus_start ?? '')} options={[{ value: '', label: t('studio/menu/first_el') }, ...elements]} onChange={(v) => field('focus_start', v)} />
          <SelectField
            label={t('studio/menu/transition')}
            value={String((screen.transition as Json | undefined)?.kind ?? '')}
            options={[{ value: '', label: t('studio/menu/none_paren') }, ...known(['fade', 'cut'], (screen.transition as Json | undefined)?.kind).map((k) => ({ value: k, label: nameOf(t, 'tr', k, ['fade', 'cut']) }))]}
            onChange={(v) => run(setScreenField, { screenId: id, field: 'transition', value: v ? { kind: v, duration: 0.6 } : undefined })}
          />
        </>,
      )}
      {section('open', t('studio/menu/trg_on_open'), <ActionBuilder doc={doc} owner={{ kind: 'screen', screenId: id }} list="on_open" run={run} screen={screen} />)}
      {section('styles', t('studio/menu/theme_styles'), <StyleLibrary doc={doc} run={run} state={viewState} selectedElement={null} screenId={id} />)}
      <button type="button" className="me-danger" onClick={() => run(deleteScreen, { id }) && onScreenDeleted()}>
        {t('studio/menu/delete_screen')}
      </button>
    </div>
  );
}

/** A lista de opções com o valor atual do arquivo, se ele não for uma delas. */
const known = (options: readonly string[], value: unknown): string[] => (typeof value === 'string' && value && !options.includes(value) ? [value, ...options] : [...options]);
const nameOf = (t: ReturnType<typeof useT>, prefix: string, value: string, options: readonly string[]): string => (options.includes(value) ? t(`studio/menu/${prefix}_${value}`) : value);
const settingName = (t: ReturnType<typeof useT>, id: string): string => ((SETTINGS as readonly string[]).includes(id) ? t(`studio/menu/set_${id.replace('.', '_')}`) : id);

const APPEAR = ['fade', 'slide', 'scale', 'pulse'] as const;
const LAYOUTS = ['column', 'row', 'grid'] as const;
const ALIGNS = ['left', 'center', 'right'] as const;

function ElementForm({ doc, screen, run, selected, rects, viewState, actions, onSelect, section }: InspectorProps & { selected: ElementRef; section: SectionOf }) {
  const t = useT();
  const { element: e, index, siblings, parent } = selected;
  const screenId = String(screen.id);
  const id = String(e.id);
  const type = String(e.type);
  const set = (field: string, value: unknown) => run(setElementField, { screenId, elementId: id, field, value });
  const rect = rects.get(id);
  const size = e.size as [number, number] | undefined;
  const styles = Object.keys((gameTheme(doc).styles ?? {}) as Json);
  const owner = { kind: 'screen' as const, screenId, elementId: id };
  const hasActions = type === 'button' || type === 'hotspot';
  const styled = type === 'button' || type === 'label';
  const moveTo = (x: number, y: number): void => {
    if (rect) set('position', positionFor(e, { ...rect, x, y }, baseFrame(doc)).map((n) => Number(Math.min(1, Math.max(0, n)).toFixed(4))));
  };
  const number = (field: string, label: string, fallback: number, min = 0, max = 99) => (
    <DraftNumber label={label} value={typeof e[field] === 'number' ? (e[field] as number) : undefined} placeholder={String(fallback)} min={min} max={max} onCommit={(v) => set(field, v)} />
  );

  const content: ReactNode[] = [];
  if (styled) content.push(<Draft key="text" label={t('studio/menu/text')} value={String(e.text ?? '')} multiline={type === 'label'} onCommit={(v) => set('text', v || undefined)} />);
  if (type === 'label')
    content.push(<SelectField key="align" label={t('studio/menu/align')} value={String(e.align ?? 'left')} options={ALIGNS.map((a) => ({ value: a, label: t(`studio/menu/align_${a}`) }))} onChange={(v) => set('align', v === 'left' ? undefined : v)} />);
  if (type === 'hotspot') content.push(<Draft key="label" label={t('studio/menu/area_name')} value={String(e.label ?? '')} onCommit={(v) => set('label', v || undefined)} />);
  if (type === 'slider' || type === 'toggle' || type === 'select') {
    content.push(
      <Draft key="label" label={t('studio/menu/label_field')} value={String(e.label ?? '')} onCommit={(v) => set('label', v || undefined)} />,
      <SelectField key="bind" label={t('studio/menu/bind')} value={String(e.bind ?? '')} options={known(SETTINGS, e.bind).map((s) => ({ value: s, label: settingName(t, s) }))} onChange={(v) => set('bind', v)} />,
    );
  }
  if (type === 'button') content.push(<AssetField key="icon" doc={doc} label={t('studio/menu/icon')} value={String(e.icon ?? '')} kind="image" onChange={(v) => set('icon', v)} />);
  if (type === 'image') content.push(<AssetField key="asset" doc={doc} label={t('studio/menu/image')} value={String(e.asset ?? '')} kind="image" onChange={(v) => set('asset', v ?? '')} />);
  if (type === 'container') {
    content.push(
      <SelectField key="layout" label={t('studio/menu/layout')} value={String(e.layout ?? 'column')} options={LAYOUTS.map((l) => ({ value: l, label: t(`studio/menu/layout_${l}`) }))} onChange={(v) => set('layout', v)} />,
      <div key="spacing">{number('spacing', t('studio/menu/spacing'), 8, 0, 400)}</div>,
    );
  }
  if (type === 'slot_grid' || type === 'gallery_grid' || (type === 'container' && e.layout === 'grid')) content.push(<div key="columns">{number('columns', t('studio/menu/columns'), type === 'slot_grid' ? 3 : type === 'gallery_grid' ? 4 : 2, 1, 12)}</div>);
  if (type === 'slot_grid') content.push(<div key="rows">{number('rows', t('studio/menu/rows'), 2, 1, 33)}</div>);

  return (
    <div className="me-element" role="group" aria-label={t('studio/menu/element_aria', { id })}>
      <h3>
        {t(`studio/menu/el_${type}`)} <small>{id}</small>
      </h3>
      {content.length > 0 && section('content', t('studio/menu/sec_content'), content)}
      {section(
        'place',
        t('studio/menu/sec_place'),
        <>
          {parent ? (
            <p className="ps-desc">
              {t('studio/menu/in_list', { id: String(parent.id) })}{' '}
              <button type="button" onClick={() => onSelect(String(parent.id))}>
                {t('studio/menu/select_parent', { id: String(parent.id) })}
              </button>
            </p>
          ) : (
            type !== 'hotspot' && (
              <div className="me-pair">
                <DraftNumber label={t('studio/menu/pos_x')} value={rect ? Math.round(rect.x) : undefined} onCommit={(v) => v !== undefined && rect && moveTo(v, rect.y)} />
                <DraftNumber label={t('studio/menu/pos_y')} value={rect ? Math.round(rect.y) : undefined} onCommit={(v) => v !== undefined && rect && moveTo(rect.x, v)} />
              </div>
            )
          )}
          {type === 'hotspot' ? (
            <HotspotArea element={e} base={baseFrame(doc).base} onChange={(area) => set('area', area)} />
          ) : (
            <>
              <div className="me-pair">
                <DraftNumber label={t('studio/menu/width_px')} value={size?.[0]} min={1} placeholder={rect ? String(Math.round(rect.w)) : undefined} onCommit={(v) => set('size', v === undefined ? undefined : [v, size?.[1] ?? Math.round(rect?.h ?? 64)])} />
                <DraftNumber label={t('studio/menu/height_px')} value={size?.[1]} min={1} placeholder={rect ? String(Math.round(rect.h)) : undefined} onCommit={(v) => set('size', v === undefined ? undefined : [size?.[0] ?? Math.round(rect?.w ?? 240), v])} />
              </div>
              {size ? (
                <button type="button" onClick={() => set('size', undefined)}>
                  {t('studio/menu/auto_size')}
                </button>
              ) : (
                <small className="ps-desc">{t('studio/menu/auto_note')}</small>
              )}
            </>
          )}
          <DraftNumber label={t('studio/menu/z')} value={typeof e.z === 'number' ? e.z : undefined} placeholder="0" onCommit={(v) => set('z', v)} />
          {!parent && type !== 'hotspot' && (
            <SelectField label={t('studio/menu/anchoring')} value={String(e.anchor ?? 'stretch')} options={[{ value: 'stretch', label: t('studio/menu/anchor_stretch') }, { value: 'edge', label: t('studio/menu/anchor_edge') }]} onChange={(v) => set('anchor', v === 'stretch' ? undefined : v)} />
          )}
        </>,
      )}
      {styled &&
        section(
          'look',
          t('studio/menu/sec_look'),
          <SelectField label={t('studio/menu/style')} value={String(e.style ?? '')} options={[{ value: '', label: t('studio/menu/type_default') }, ...known(styles, e.style).map((s) => ({ value: s, label: s }))]} onChange={(v) => set('style', v || undefined)} />,
        )}
      {hasActions &&
        section(
          'actions',
          t('studio/menu/sec_actions'),
          <>
            <ActionBuilder doc={doc} owner={owner} list="actions" run={run} screen={screen} />
            <ActionBuilder doc={doc} owner={owner} list="on_hover" run={run} screen={screen} />
          </>,
        )}
      {section(
        'more',
        t('studio/menu/sec_more'),
        <>
          <Draft label={t('studio/menu/tooltip')} value={String(e.tooltip ?? '')} onCommit={(v) => set('tooltip', v || undefined)} />
          <SelectField
            label={t('studio/menu/appear')}
            value={String((e.appear as Json | undefined)?.kind ?? '')}
            options={[{ value: '', label: t('studio/menu/no_anim') }, ...known(APPEAR, (e.appear as Json | undefined)?.kind).map((k) => ({ value: k, label: nameOf(t, 'an', k, APPEAR) }))]}
            onChange={(v) => set('appear', v ? { ...(e.appear as Json | undefined), kind: v, duration: 0.4 } : undefined)}
          />
          <ConditionSummary label={t('studio/menu/appear_if')} list={(e.visible_if ?? []) as Json[]} onClear={() => set('visible_if', undefined)} />
          <ConditionSummary label={t('studio/menu/enabled_if')} list={(e.enabled_if ?? []) as Json[]} onClear={() => set('enabled_if', undefined)} />
          <Draft label={t('studio/menu/shortcut')} value={String(e.shortcut ?? '')} placeholder="vn_quick_save" onCommit={(v) => set('shortcut', v || undefined)} />
          <FocusNeighbors screen={screen} element={e} onChange={(f) => set('focus', f)} />
        </>,
      )}
      {styled && section('styles', t('studio/menu/theme_styles'), <StyleLibrary doc={doc} run={run} state={viewState} selectedElement={e} screenId={screenId} />)}
      <div className="me-element-actions">
        <button type="button" disabled={index === 0} onClick={() => run(reorderElement, { screenId, elementId: id, toIndex: index - 1 })}>
          {t('studio/menu/move_up', { id })}
        </button>
        <button type="button" disabled={index === siblings.length - 1} onClick={() => run(reorderElement, { screenId, elementId: id, toIndex: index + 1 })}>
          {t('studio/menu/move_down', { id })}
        </button>
        <button type="button" onClick={() => actions?.duplicate()}>
          {t('studio/menu/duplicate', { id })}
        </button>
        <button type="button" className="me-danger" onClick={() => run(deleteElement, { screenId, elementId: id }) && onSelect(null)}>
          {t('studio/menu/delete_el', { id })}
        </button>
      </div>
    </div>
  );
}

/** Retângulo de uma área clicável em pixels; polígono e área por camada continuam como estão no arquivo. */
function HotspotArea({ element, base, onChange }: { element: Json; base: [number, number]; onChange: (area: Json) => void }) {
  const t = useT();
  const area = (element.area ?? {}) as Json;
  if (!Array.isArray(area.rect)) return <p className="ps-desc">{t('studio/menu/area_fixed')}</p>;
  const px = (area.rect as number[]).map((v, i) => Math.round(v * base[i % 2 === 0 ? 0 : 1]));
  const field = (i: number, label: string) => (
    <DraftNumber
      label={label}
      value={px[i]}
      min={i < 2 ? undefined : 1}
      onCommit={(v) => {
        if (v === undefined) return;
        const rect = [...(area.rect as number[])];
        rect[i] = Number(Math.min(1, Math.max(0, v / base[i % 2 === 0 ? 0 : 1])).toFixed(4));
        onChange({ ...area, rect });
      }}
    />
  );
  return (
    <>
      <div className="me-pair">
        {field(0, t('studio/menu/pos_x'))}
        {field(1, t('studio/menu/pos_y'))}
      </div>
      <div className="me-pair">
        {field(2, t('studio/menu/width_px'))}
        {field(3, t('studio/menu/height_px'))}
      </div>
    </>
  );
}

function ConditionSummary({ label, list, onClear }: { label: string; list: Json[]; onClear: () => void }) {
  const t = useT();
  if (!list.length) return null;
  return (
    <p className="ps-desc">
      {label}: {list.map((c) => `${String(c.variable)} ${String(c.operator)} ${JSON.stringify(c.value)}`).join(` ${t('studio/menu/and')} `)}{' '}
      <button type="button" onClick={onClear}>
        {t('studio/menu/remove_cond', { label })}
      </button>
    </p>
  );
}

function FocusNeighbors({ screen, element, onChange }: { screen: Json; element: Json; onChange: (v: Json | undefined) => void }) {
  const t = useT();
  const focus = (element.focus ?? {}) as Record<string, string>;
  const options = [{ value: '', label: t('studio/menu/by_position') }];
  walkElements(screen, ({ element: o }) => {
    if (o.type !== 'container' && o.id !== element.id) options.push({ value: String(o.id), label: String(o.id) });
  });
  if (!['button', 'hotspot', 'slider', 'toggle', 'select'].includes(String(element.type))) return null;
  return (
    <details>
      <summary>{t('studio/menu/focus_neighbors')}</summary>
      {(['up', 'down', 'left', 'right'] as const).map((d) => (
        <SelectField
          key={d}
          label={t('studio/menu/focus_dir', { dir: t(`studio/menu/dir_${d}`) })}
          value={focus[d] ?? ''}
          options={options}
          onChange={(v) => {
            const next = { ...focus, [d]: v };
            if (!v) delete next[d];
            onChange(Object.keys(next).length ? next : undefined);
          }}
        />
      ))}
    </details>
  );
}
