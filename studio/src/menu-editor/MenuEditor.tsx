import { galleryViewOf, hasGalleryGrid, screenListed } from './gallery-view';
import { hasGallery } from '../gallery/model';
import '../settings/settings.css';
import './menu-editor.css';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Command, DocumentStore, LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { CheckField, SelectField } from '../settings/fields';
import { ActionBuilder } from './ActionBuilder';
import { Canvas } from './Canvas';
import { SetEditor } from './SetEditor';
import { StyleLibrary } from './StyleLibrary';
import { checkScreen, initialFocus, nextFocus, type Dir } from './checks';
import { ASPECTS, type AspectId } from './layout';
import {
  ELEMENT_TYPES,
  SCREEN_KINDS,
  addElement,
  createScreen,
  deleteElement,
  deleteScreen,
  duplicateElement,
  elementIdBase,
  findElement,
  moveElement,
  newElement,
  reorderElement,
  screensOf,
  setElementField,
  setScreenField,
  setsOf,
  uniqueElementId,
  validateScreenId,
  type ElementType,
  type Json,
  type ScreenKind,
} from './model';
import { Draft, DraftNumber } from './shared';
import { SCREEN_TEMPLATES, templateById } from './templates';
import { useDoc, type Run } from './use-doc';
import { viewStates, type ViewState } from './view-state';

const elementLabel = (type: string, t: ReturnType<typeof useT>): string => (ELEMENT_TYPES as readonly string[]).includes(type) ? t(`studio/menu/el_${type}`) : type;

export interface MenuEditorProps {
  store?: DocumentStore;
  initialScreenId?: string;
}

export function MenuEditor({ store: given, initialScreenId }: MenuEditorProps) {
  const t = useT();
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const [tab, setTab] = useState<'screens' | 'sets'>('screens');
  const [screenId, setScreenId] = useState<string | null>(initialScreenId ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const [aspect, setAspect] = useState<AspectId>('16:9');
  const [viewState, setViewState] = useState<ViewState>('normal');
  const [snap, setSnap] = useState(true);
  const [safe, setSafe] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [locale, setLocale] = useState('');
  const [stack, setStack] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [newId, setNewId] = useState('');
  const [newKind, setNewKind] = useState<ScreenKind>('custom');
  const [newTemplate, setNewTemplate] = useState('blank');
  const [selectedSet, setSelectedSet] = useState<string | null>(null);

  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(0);
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target?.kind === 'ui') {
      setTab('screens');
      setScreenId(target.screenId);
      setSelected(target.elementId ?? null);
    } else if (target?.kind === 'set') {
      setTab('sets');
      setSelectedSet(target.setId);
    }
  }

  const [unlockAll, setUnlockAll] = useState(false);
  const screens = useMemo(() => (doc ? screensOf(doc).filter((s) => screenListed(doc, s)) : []), [doc]);
  const run: Run = <A,>(command: Command<A>, args: A, coalesceKey?: string): boolean => {
    if (!store || !doc) return false;
    try {
      const ops = command.build(doc, args);
      if (ops.length) store.applyEdit(ops, { label: typeof command.label === 'function' ? command.label(args) : command.label, autoTest: true, coalesceKey });
      setStatus(null);
      return true;
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  const shownId = previewing && stack.length ? stack[stack.length - 1]! : screenId;
  const screen = doc && shownId ? (doc.ui[shownId] ?? null) : null;

  const defaultLocale = String(doc?.project.default_locale ?? '');
  const locales = useMemo(() => (doc ? [...new Set([defaultLocale, ...Object.keys(doc.locales)].filter(Boolean))] : []), [doc, defaultLocale]);

  if (!store || !doc) return null;

  const startPreview = (on: boolean) => {
    setPreviewing(on);
    setMessage(null);
    setStates({});
    if (on && screenId && doc.ui[screenId]) {
      setStack([screenId]);
      setFocus(initialFocus(doc, doc.ui[screenId]!, aspect));
    } else setStack([]);
  };

  const textFor = (e: Json, field: 'text' | 'label' | 'tooltip'): string => {
    const raw = (e[field] as string | undefined) ?? '';
    if (!locale || locale === defaultLocale || !shownId) return raw;
    const key = `ui/${shownId}/${String(e.id)}${field === 'tooltip' ? '/tooltip' : ''}`;
    const entry = doc.locales[locale]?.[key];
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object' && typeof (entry as { text?: unknown }).text === 'string') return (entry as { text: string }).text;
    return raw;
  };

  const goTo = (id: string) => {
    const target = doc.ui[id];
    if (!target) return setMessage(t('studio/menu/err_no_screen', { id: id }));
    setStack((s) => [...s, id]);
    setFocus(initialFocus(doc, target, aspect));
  };
  const goBack = () => {
    if (stack.length < 2) return setMessage(t('studio/menu/err_no_prev'));
    const next = stack.slice(0, -1);
    setStack(next);
    setFocus(initialFocus(doc, doc.ui[next[next.length - 1]!]!, aspect));
  };
  const activate = (id: string) => {
    if (!screen) return;
    const ref = findElement(screen, id);
    if (!ref) return;
    setFocus(id);
    const actions = [...((ref.element.actions ?? []) as Json[])];
    const notes: string[] = [];
    for (const a of actions) {
      switch (a.do) {
        case 'open_screen':
          goTo(String(a.screen));
          break;
        case 'close_screen':
        case 'back':
          goBack();
          break;
        case 'set_state':
          setStates((s) => ({ ...s, [String(a.target)]: String(a.state) }));
          break;
        case 'toggle_state': {
          const list = (a.states ?? []) as string[];
          setStates((s) => ({ ...s, [String(a.target)]: list[(list.indexOf(s[String(a.target)] ?? list[0] ?? '') + 1) % Math.max(list.length, 1)] ?? '' }));
          break;
        }
        default:
          notes.push(String(a.do));
      }
    }
    setMessage(notes.length ? t('studio/menu/simulated', { list: notes.join(', ') }) : null);
  };
  const press = (key: Dir | 'ok' | 'back') => {
    if (!screen) return;
    if (key === 'ok') return focus ? activate(focus) : undefined;
    if (key === 'back') return goBack();
    const from = focus ?? initialFocus(doc, screen, aspect);
    if (!from) return;
    const next = nextFocus(doc, screen, from, key, aspect);
    if (next) setFocus(next);
  };
  const onPreviewKey = (e: ReactKeyboardEvent) => {
    const map: Record<string, Dir | 'ok' | 'back'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', ' ': 'ok', Escape: 'back' };
    const k = map[e.key];
    if (!k) return;
    e.preventDefault();
    press(k);
  };

  const createNewScreen = () => {
    const template = templateById(newTemplate);
    if (run(createScreen, { id: newId, kind: newKind, template: template?.build() })) {
      setScreenId(newId);
      setSelected(null);
      setNewId('');
    }
  };

  const addOfType = (type: ElementType) => {
    if (!screen || !screenId) return;
    const parent = selected ? findElement(screen, selected) : null;
    const id = uniqueElementId(screen, elementIdBase(type));
    const parentId = parent?.element.type === 'container' ? String(parent.element.id) : undefined;
    if (run(addElement, { screenId, element: newElement(type, id), parentId })) setSelected(id);
  };

  const checks = screen ? checkScreen(doc, screen) : [];
  const idError = newId ? validateScreenId(doc, newId) : null;
  const current = screen && selected ? findElement(screen, selected) : null;

  return (
    <section className="menu-editor" aria-labelledby="me-title">
      <h2 id="me-title">{t('studio/menu/title')}</h2>
      {status && <p role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}
      <datalist id="me-assets">
        {Object.keys(doc.assets).map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>

      <div role="tablist" aria-label={t('studio/menu/what_to_edit')} className="ps-inline">
        <button type="button" role="tab" aria-selected={tab === 'screens'} onClick={() => setTab('screens')}>
          {t('studio/menu/tab_screens')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'sets'} onClick={() => setTab('sets')}>
          {t('studio/menu/tab_sets')}
        </button>
      </div>

      {tab === 'sets' ? (
        <SetEditor doc={doc} run={run} selectedSet={selectedSet} onSelect={setSelectedSet} />
      ) : (
        <div className="me-body">
          <aside className="me-side">
            <ul className="cm-list" aria-label={t('studio/menu/screens_list')}>
              {screens.map((s) => (
                <li key={String(s.id)}>
                  <button
                    type="button"
                    aria-pressed={s.id === screenId}
                    onClick={() => {
                      setScreenId(String(s.id));
                      setSelected(null);
                      if (previewing) startPreview(false);
                    }}
                  >
                    {String(s.id)} <small>({String(s.kind)})</small>
                  </button>
                </li>
              ))}
              {!screens.length && <li className="ps-desc">{t('studio/menu/no_screens')}</li>}
              {!hasGallery(doc) && <li className="ps-desc">{t('studio/menu/gallery_note')}</li>}
            </ul>
            <fieldset className="ps-section">
              <legend>{t('studio/menu/new_screen')}</legend>
              <Draft label={t('studio/menu/screen_name')} value={newId} error={idError} onCommit={setNewId} />
              <SelectField label={t('studio/menu/kind')} value={newKind} options={SCREEN_KINDS.map((k) => ({ value: k, label: k }))} onChange={(v) => setNewKind(v as ScreenKind)} />
              <SelectField label={t('studio/menu/template')} value={newTemplate} hint={templateById(newTemplate)?.description} options={SCREEN_TEMPLATES.map((tpl) => ({ value: tpl.id, label: tpl.label }))} onChange={setNewTemplate} />
              <button type="button" disabled={!newId || !!idError} onClick={createNewScreen}>
                {t('studio/menu/create_screen')}
              </button>
            </fieldset>
            {screen && screenId && (
              <fieldset className="ps-section">
                <legend>{t('studio/menu/element_lib')}</legend>
                <div className="me-library">
                  {ELEMENT_TYPES.map((et) => (
                    <button key={et} type="button" onClick={() => addOfType(et)}>
                      {elementLabel(et, t)}
                    </button>
                  ))}
                </div>
                <small>{t('studio/menu/element_enters')}</small>
              </fieldset>
            )}
          </aside>

          <div className="me-main">
            {!screen && <p className="ps-desc">{t('studio/menu/pick_screen')}</p>}
            {screen && screenId && (
              <>
                <div className="me-toolbar" role="toolbar" aria-label={t('studio/menu/canvas')}>
                  <SelectField label={t('studio/menu/aspect')} value={aspect} options={ASPECTS.map((a) => ({ value: a.id, label: a.id === 'portrait' ? t('studio/menu/aspect_portrait') : a.label }))} onChange={(v) => setAspect(v as AspectId)} />
                  <SelectField label={t('studio/menu/button_state')} value={viewState} options={viewStates().map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => setViewState(v as ViewState)} />
                  <SelectField label={t('studio/menu/preview_locale')} value={locale || defaultLocale} options={locales.map((l) => ({ value: l, label: l }))} onChange={setLocale} />
                  <CheckField label={t('studio/menu/snap')} checked={snap} onChange={setSnap} />
                  <CheckField label={t('studio/menu/safe')} checked={safe} onChange={setSafe} />
                  {hasGalleryGrid(screen) && <CheckField label={t('studio/menu/unlock_all')} checked={unlockAll} onChange={setUnlockAll} />}
                  <CheckField label={t('studio/menu/live_preview')} checked={previewing} onChange={startPreview} />
                </div>
                {previewing && (
                  <p className="ps-desc" role="status">
                    {t('studio/menu/preview_help', { id: shownId ?? '' })} {message}
                  </p>
                )}
                {previewing && <GamepadInput onInput={press} />}
                <Canvas
                  doc={doc}
                  screen={screen}
                  gallery={galleryViewOf(doc, unlockAll)}
                  aspect={aspect}
                  selectedId={selected}
                  onSelect={setSelected}
                  onMove={(id, position, key) => run(moveElement, { screenId: screen.id as string, elementId: id, position }, key)}
                  viewState={viewState}
                  snap={snap}
                  safeArea={safe}
                  preview={previewing ? { focus, states, text: textFor, onActivate: activate, onKey: onPreviewKey } : undefined}
                />
                <Checks checks={checks} onGo={(id) => setSelected(id)} />
              </>
            )}
          </div>

          <aside className="me-inspector">
            {screen && screenId && !previewing && (
              <>
                <ScreenForm doc={doc} screen={screen} run={run} onDelete={() => setScreenId(null)} />
                <ActionBuilder doc={doc} owner={{ kind: 'screen', screenId }} list="on_open" run={run} screen={screen} />
                {current && (
                  <ElementForm
                    key={`${screenId}/${selected}`}
                    doc={doc}
                    screenId={screenId}
                    screen={screen}
                    element={current.element}
                    index={current.index}
                    count={current.siblings.length}
                    run={run}
                    onDeleted={() => setSelected(null)}
                  />
                )}
                <StyleLibrary doc={doc} run={run} state={viewState} selectedElement={current?.element ?? null} screenId={screenId} />
              </>
            )}
          </aside>
        </div>
      )}
      <p className="ps-desc">{t('studio/menu/sets_in_use', { count: setsOf(doc).length })}</p>
    </section>
  );
}

function Checks({ checks, onGo }: { checks: ReturnType<typeof checkScreen>; onGo: (id: string) => void }) {
  const t = useT();
  return (
    <section className="ps-section" aria-label={t('studio/menu/checks_aria')}>
      <h3>{t('studio/menu/checks_h')}</h3>
      {checks.length === 0 ? (
        <p className="ps-ok">{t('studio/menu/checks_ok')}</p>
      ) : (
        <ul className="me-checks">
          {checks.map((c) => (
            <li key={`${c.code}/${c.elementId}`} data-code={c.code} className={c.level === 'warning' ? 'ps-warn' : ''}>
              {c.message}{' '}
              <button type="button" onClick={() => onGo(c.elementId)}>
                {t('studio/menu/go_to', { id: c.elementId })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ScreenForm({ doc, screen, run, onDelete }: { doc: LogicalDocument; screen: Json; run: Run; onDelete: () => void }) {
  const t = useT();
  const id = String(screen.id);
  const sets = setsOf(doc).map((s) => ({ value: String(s.id), label: String(s.id) }));
  const field = (f: 'set' | 'music' | 'focus_start', v: string) => run(setScreenField, { screenId: id, field: f, value: v || undefined });
  const elements = ((screen.elements ?? []) as Json[]).map((e) => ({ value: String(e.id), label: String(e.id) }));
  return (
    <fieldset className="ps-section" aria-label={t('studio/menu/screen_aria', { id: id })}>
      <legend>{t('studio/menu/screen_aria', { id: id })}</legend>
      <SelectField label={t('studio/menu/bg_set')} value={String(screen.set ?? '')} options={[{ value: '', label: t('studio/menu/none_m') }, ...sets]} onChange={(v) => field('set', v)} />
      <Draft label={t('studio/menu/music')} value={String(screen.music ?? '')} list="me-assets" onCommit={(v) => field('music', v)} />
      <SelectField label={t('studio/menu/focus_start')} value={String(screen.focus_start ?? '')} options={[{ value: '', label: t('studio/menu/first_el') }, ...elements]} onChange={(v) => field('focus_start', v)} />
      <SelectField
        label={t('studio/menu/transition')}
        value={String((screen.transition as Json | undefined)?.kind ?? '')}
        options={[{ value: '', label: t('studio/menu/none_paren') }, { value: 'fade', label: 'fade' }, { value: 'cut', label: 'cut' }]}
        onChange={(v) => run(setScreenField, { screenId: id, field: 'transition', value: v ? { kind: v, duration: 0.6 } : undefined })}
      />
      <button type="button" onClick={() => run(deleteScreen, { id }) && onDelete()}>
        {t('studio/menu/delete_screen')}
      </button>
    </fieldset>
  );
}

function ElementForm({ doc, screenId, screen, element: e, index, count, run, onDeleted }: { doc: LogicalDocument; screenId: string; screen: Json; element: Json; index: number; count: number; run: Run; onDeleted: () => void }) {
  const t = useT();
  const id = String(e.id);
  const type = String(e.type);
  const set = (field: string, value: unknown, key?: string) => run(setElementField, { screenId, elementId: id, field, value }, key);
  const pos = (e.position as [number, number] | undefined) ?? [0.5, 0.5];
  const size = e.size as [number, number] | undefined;
  const styles = Object.keys({ ...(doc.theme.styles as Json | undefined) });
  const owner = { kind: 'screen' as const, screenId, elementId: id };
  const hasActions = type === 'button' || type === 'hotspot';
  const visible = (e.visible_if ?? []) as Json[];
  const enabled = (e.enabled_if ?? []) as Json[];
  return (
    <fieldset className="ps-section me-element" aria-label={t('studio/menu/element_aria', { id: id })}>
      <legend>
        {elementLabel(type, t)}: {id}
      </legend>
      {(type === 'button' || type === 'label') && <Draft label={t('studio/menu/text')} value={String(e.text ?? '')} onCommit={(v) => set('text', v || undefined)} />}
      {type === 'hotspot' && <Draft label={t('studio/menu/area_name')} value={String(e.label ?? '')} onCommit={(v) => set('label', v || undefined)} />}
      {(type === 'button' || type === 'image') && <Draft label={type === 'image' ? t('studio/menu/image') : t('studio/menu/icon')} value={String(e[type === 'image' ? 'asset' : 'icon'] ?? '')} list="me-assets" onCommit={(v) => set(type === 'image' ? 'asset' : 'icon', v || undefined)} />}
      <Draft label={t('studio/menu/tooltip')} value={String(e.tooltip ?? '')} onCommit={(v) => set('tooltip', v || undefined)} />
      {(type === 'button' || type === 'label') && <SelectField label={t('studio/menu/style')} value={String(e.style ?? '')} options={[{ value: '', label: t('studio/menu/type_default') }, ...styles.map((s) => ({ value: s, label: s }))]} onChange={(v) => set('style', v || undefined)} />}
      {(type === 'slider' || type === 'toggle' || type === 'select') && <Draft label={t('studio/menu/bind')} value={String(e.bind ?? '')} onCommit={(v) => set('bind', v)} />}
      <div className="ps-inline">
        <DraftNumber label={t('studio/menu/pos_x')} value={pos[0]} step={0.01} min={0} max={1} onCommit={(v) => set('position', [v ?? 0.5, pos[1]])} />
        <DraftNumber label={t('studio/menu/pos_y')} value={pos[1]} step={0.01} min={0} max={1} onCommit={(v) => set('position', [pos[0], v ?? 0.5])} />
        <DraftNumber label={t('studio/menu/width_px')} value={size?.[0]} onCommit={(v) => set('size', v === undefined ? undefined : [v, size?.[1] ?? 64])} />
        <DraftNumber label={t('studio/menu/height_px')} value={size?.[1]} onCommit={(v) => set('size', v === undefined ? undefined : [size?.[0] ?? 240, v])} />
        <DraftNumber label={t('studio/menu/z')} value={typeof e.z === 'number' ? e.z : undefined} onCommit={(v) => set('z', v)} />
      </div>
      <SelectField label={t('studio/menu/anchoring')} value={String(e.anchor ?? 'stretch')} options={[{ value: 'stretch', label: t('studio/menu/anchor_stretch') }, { value: 'edge', label: t('studio/menu/anchor_edge') }]} onChange={(v) => set('anchor', v === 'stretch' ? undefined : v)} />
      <Draft label={t('studio/menu/shortcut')} value={String(e.shortcut ?? '')} placeholder="vn_quick_save" onCommit={(v) => set('shortcut', v || undefined)} />
      <ConditionSummary label={t('studio/menu/appear_if')} list={visible} onClear={() => set('visible_if', undefined)} />
      <ConditionSummary label={t('studio/menu/enabled_if')} list={enabled} onClear={() => set('enabled_if', undefined)} />
      <FocusNeighbors screen={screen} element={e} onChange={(f) => set('focus', f)} />
      <SelectField
        label={t('studio/menu/appear')}
        value={String((e.appear as Json | undefined)?.kind ?? '')}
        options={[{ value: '', label: t('studio/menu/no_anim') }, ...['fade', 'slide', 'scale', 'pulse'].map((k) => ({ value: k, label: k }))]}
        onChange={(v) => set('appear', v ? { ...(e.appear as Json | undefined), kind: v, duration: 0.4 } : undefined)}
      />
      {hasActions && <ActionBuilder doc={doc} owner={owner} list="actions" run={run} screen={screen} />}
      {hasActions && <ActionBuilder doc={doc} owner={owner} list="on_hover" run={run} screen={screen} />}
      <div className="ps-inline">
        <button type="button" disabled={index === 0} onClick={() => run(reorderElement, { screenId, elementId: id, toIndex: index - 1 })}>
          {t('studio/menu/move_up', { id: id })}
        </button>
        <button type="button" disabled={index === count - 1} onClick={() => run(reorderElement, { screenId, elementId: id, toIndex: index + 1 })}>
          {t('studio/menu/move_down', { id: id })}
        </button>
        <button type="button" onClick={() => run(duplicateElement, { screenId, elementId: id })}>
          {t('studio/menu/duplicate', { id: id })}
        </button>
        <button type="button" onClick={() => run(deleteElement, { screenId, elementId: id }) && onDeleted()}>
          {t('studio/menu/delete_el', { id: id })}
        </button>
      </div>
    </fieldset>
  );
}

function ConditionSummary({ label, list, onClear }: { label: string; list: Json[]; onClear: () => void }) {
  const t = useT();
  if (!list.length) return null;
  return (
    <p className="ps-desc">
      {label}: {list.map((c) => `${String(c.variable)} ${String(c.operator)} ${JSON.stringify(c.value)}`).join(` ${t('studio/menu/and')} `)}{' '}
      <button type="button" onClick={onClear}>
        {t('studio/menu/remove_cond', { label: label })}
      </button>
    </p>
  );
}

function FocusNeighbors({ screen, element, onChange }: { screen: Json; element: Json; onChange: (v: Json | undefined) => void }) {
  const t = useT();
  const focus = (element.focus ?? {}) as Record<string, string>;
  const others = ((screen.elements ?? []) as Json[]).flatMap(function walk(x): Json[] {
    return x.type === 'container' ? ((x.children ?? []) as Json[]).flatMap(walk) : [x];
  });
  const options = [{ value: '', label: t('studio/menu/by_position') }, ...others.filter((o) => o.id !== element.id).map((o) => ({ value: String(o.id), label: String(o.id) }))];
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

type PadInput = Dir | 'ok' | 'back';
const PAD_BUTTONS: [number, PadInput][] = [[12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'], [0, 'ok'], [1, 'back']];

/** Gamepad da prévia ao vivo: D-pad move o foco, A ativa e B volta (mapeamento padrão do navegador). */
function GamepadInput({ onInput }: { onInput: (input: PadInput) => void }) {
  const handler = useRef(onInput);
  useEffect(() => {
    handler.current = onInput;
  });
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    let raf = 0;
    const down = new Set<number>();
    const poll = () => {
      for (const pad of navigator.getGamepads()) {
        if (!pad) continue;
        for (const [button, input] of PAD_BUTTONS) {
          const pressed = !!pad.buttons[button]?.pressed;
          if (pressed && !down.has(button)) handler.current(input);
          if (pressed) down.add(button);
          else down.delete(button);
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, []);
  return null;
}
