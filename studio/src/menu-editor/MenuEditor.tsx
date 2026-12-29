import { galleryViewOf, hasGalleryGrid, screenListed } from './gallery-view';
import '../settings/settings.css';
import './menu-editor.css';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Command, DocumentStore } from '../document';
import { useT } from '../i18n';
import { useDocumentSession } from '../document/session';
import { useDockRequest } from '../navigation/dock';
import { useReveal } from '../navigation/reveal';
import { testScreen } from '../../preview/test-screen';
import { CheckField, SelectField } from '../settings/fields';
import { Canvas } from './Canvas';
import { Inspector } from './Inspector';
import { ScreensPanel } from './ScreensPanel';
import { SetEditor } from './SetEditor';
import { checkScreen, initialFocus, nextFocus, type Dir, type MenuCheck } from './checks';
import { ASPECTS, baseFrame, layoutScreen, type AspectId, type LayoutOptions } from './layout';
import { addElement, elementIdBase, findElement, moveElement, newElement, screensOf, selectedRef, setsOf, uniqueElementId, type ElementType, type Json } from './model';
import { localeText, runtimeTextIn } from './runtime-text';
import { useDoc, type Run } from './use-doc';
import { useMeasure } from './use-measure';
import { viewStates, type ViewState } from './view-state';

export interface MenuEditorProps {
  store?: DocumentStore;
  initialScreenId?: string;
}

type Status = { kind: 'ok' | 'error'; text: string };

/** Editor de telas (UI Spec §9): telas e elementos à esquerda, a tela no meio, propriedades da seleção à direita. */
export function MenuEditor({ store: given, initialScreenId }: MenuEditorProps) {
  const t = useT();
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const measure = useMeasure(doc);
  const [tab, setTab] = useState<'screens' | 'sets'>('screens');
  const [screenId, setScreenId] = useState<string | null>(initialScreenId ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const [aspect, setAspect] = useState<AspectId>('16:9');
  const [viewState, setViewState] = useState<ViewState>('normal');
  const [snap, setSnap] = useState(true);
  const [safe, setSafe] = useState(false);
  const [conditional, setConditional] = useState(true);
  const [unlockAll, setUnlockAll] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [locale, setLocale] = useState('');
  const [stack, setStack] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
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
  const shownLocale = locale || defaultLocale;
  const text = useCallback(
    (e: Json, field: 'text' | 'label' | 'tooltip'): string => {
      const raw = (e[field] as string | undefined) ?? '';
      if (!doc || !shownId || shownLocale === defaultLocale) return raw;
      return localeText(doc, shownLocale, `ui/${shownId}/${String(e.id)}${field === 'tooltip' ? '/tooltip' : ''}`) ?? raw;
    },
    [doc, shownId, shownLocale, defaultLocale],
  );
  const runtimeText = useMemo(() => (doc ? runtimeTextIn(doc, shownLocale) : undefined), [doc, shownLocale]);
  const gallery = useMemo(() => (doc ? galleryViewOf(doc, unlockAll) : undefined), [doc, unlockAll]);
  const options = useMemo<LayoutOptions>(() => ({ measure, text, runtimeText }), [measure, text, runtimeText]);
  const checks = useMemo(() => (doc && screen ? checkScreen(doc, screen, options) : []), [doc, screen, options]);
  const baseRects = useMemo(() => (doc && screen ? layoutScreen(doc, screen, baseFrame(doc), options) : new Map()), [doc, screen, options]);

  if (!store || !doc) return null;

  const openScreen = (id: string): void => {
    setScreenId(id);
    setSelected(null);
    if (previewing) startPreview(false);
  };
  const startPreview = (on: boolean): void => {
    setPreviewing(on);
    setMessage(null);
    setStates({});
    if (on && screenId && doc.ui[screenId]) {
      setStack([screenId]);
      setFocus(initialFocus(doc, doc.ui[screenId]!, aspect, options));
    } else setStack([]);
  };

  const goTo = (id: string) => {
    const target = doc.ui[id];
    if (!target) return setMessage(t('studio/menu/err_no_screen', { id: id }));
    setStack((s) => [...s, id]);
    setFocus(initialFocus(doc, target, aspect, options));
  };
  const goBack = () => {
    if (stack.length < 2) return setMessage(t('studio/menu/err_no_prev'));
    const next = stack.slice(0, -1);
    setStack(next);
    setFocus(initialFocus(doc, doc.ui[next[next.length - 1]!]!, aspect, options));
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
    const from = focus ?? initialFocus(doc, screen, aspect, options);
    if (!from) return;
    const next = nextFocus(doc, screen, from, key, aspect, options);
    if (next) setFocus(next);
  };
  const onPreviewKey = (e: ReactKeyboardEvent) => {
    const map: Record<string, Dir | 'ok' | 'back'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', ' ': 'ok', Escape: 'back' };
    const k = map[e.key];
    if (!k) return;
    e.preventDefault();
    press(k);
  };

  const addOfType = (type: ElementType) => {
    if (!screen || !screenId) return;
    const parent = selected ? findElement(screen, selected) : null;
    const id = uniqueElementId(screen, elementIdBase(type));
    const parentId = parent?.element.type === 'container' ? String(parent.element.id) : undefined;
    if (run(addElement, { screenId, element: newElement(type, id), parentId })) setSelected(id);
  };

  const testInGame = async (): Promise<void> => {
    if (!screenId) return;
    useDockRequest.getState().open('preview');
    setStatus({ kind: 'ok', text: t('studio/menu/test_opening') });
    const r = await testScreen(store, screenId);
    setStatus(
      r.result === 'shown'
        ? { kind: 'ok', text: t('studio/menu/test_shown', { id: screenId }) }
        : { kind: 'error', text: r.result === 'no_preview' ? t('studio/scene/test_no_preview') : t('studio/menu/test_failed', { detail: r.detail }) },
    );
  };

  return (
    <section className="menu-editor" aria-labelledby="me-title">
      <div className="me-head">
        <h2 id="me-title">{t('studio/menu/title')}</h2>
        <div role="tablist" aria-label={t('studio/menu/what_to_edit')} className="me-tabs">
          <button type="button" role="tab" aria-selected={tab === 'screens'} onClick={() => setTab('screens')}>
            {t('studio/menu/tab_screens')}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'sets'} onClick={() => setTab('sets')}>
            {t('studio/menu/tab_sets')}
          </button>
        </div>
        {status && (
          <p className="me-status" role={status.kind === 'error' ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
        {tab === 'screens' && screen && screenId && (
          <button type="button" className="me-test" title={t('studio/menu/test_hint')} onClick={() => void testInGame()}>
            {t('studio/menu/test_in_game')}
          </button>
        )}
      </div>
      <datalist id="me-assets">
        {Object.keys(doc.assets).map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>

      {tab === 'sets' ? (
        <div className="me-scroll">
          <SetEditor doc={doc} run={run} selectedSet={selectedSet} onSelect={setSelectedSet} />
          <p className="ps-desc">{t('studio/menu/sets_in_use', { count: setsOf(doc).length })}</p>
        </div>
      ) : (
        <div className="me-columns">
          <ScreensPanel doc={doc} screens={screens} screenId={screenId} run={run} onOpen={openScreen} onAdd={screen && screenId && !previewing ? addOfType : null} />

          <div className="me-center">
            {!screen && <p className="ps-desc me-empty">{t('studio/menu/pick_screen')}</p>}
            {screen && screenId && (
              <>
                <div className="me-toolbar" role="toolbar" aria-label={t('studio/menu/canvas')}>
                  <SelectField label={t('studio/menu/aspect')} value={aspect} options={ASPECTS.map((a) => ({ value: a.id, label: a.id === 'portrait' ? t('studio/menu/aspect_portrait') : a.label }))} onChange={(v) => setAspect(v as AspectId)} />
                  <SelectField label={t('studio/menu/button_state')} value={viewState} options={viewStates().map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => setViewState(v as ViewState)} />
                  <SelectField label={t('studio/menu/preview_locale')} value={shownLocale} options={locales.map((l) => ({ value: l, label: l }))} onChange={setLocale} />
                  <CheckField label={t('studio/menu/snap')} checked={snap} onChange={setSnap} />
                  <CheckField label={t('studio/menu/safe')} checked={safe} onChange={setSafe} />
                  <CheckField label={t('studio/menu/conditional')} checked={conditional} onChange={setConditional} />
                  {hasGalleryGrid(screen) && <CheckField label={t('studio/menu/unlock_all')} checked={unlockAll} onChange={setUnlockAll} />}
                  <CheckField label={t('studio/menu/live_preview')} checked={previewing} onChange={startPreview} />
                </div>
                {previewing && (
                  <p className="ps-desc me-preview-help" role="status">
                    {t('studio/menu/preview_help', { id: shownId ?? '' })} {message}
                  </p>
                )}
                {previewing && <GamepadInput onInput={press} />}
                <Canvas
                  doc={doc}
                  screen={screen}
                  measure={measure}
                  text={text}
                  runtimeText={runtimeText}
                  gallery={gallery}
                  conditional={conditional}
                  aspect={aspect}
                  selectedId={selected}
                  onSelect={setSelected}
                  onMove={(id, position, key) => run(moveElement, { screenId: screen.id as string, elementId: id, position }, key)}
                  viewState={viewState}
                  snap={snap}
                  safeArea={safe}
                  preview={previewing ? { focus, states, onActivate: activate, onKey: onPreviewKey } : undefined}
                />
                <Checks checks={checks} onGo={(id) => setSelected(id)} />
              </>
            )}
          </div>

          {screen && screenId && !previewing ? (
            <Inspector doc={doc} screen={screen} run={run} selected={selectedRef(screen, selected)} rects={baseRects} viewState={viewState} onSelect={setSelected} onScreenDeleted={() => setScreenId(null)} />
          ) : (
            <aside className="me-inspector" aria-label={t('studio/menu/properties')} />
          )}
        </div>
      )}
    </section>
  );
}

/** Avisos da tela numa linha que abre: a contagem fica sempre à vista sem tirar espaço da área de edição. */
function Checks({ checks, onGo }: { checks: MenuCheck[]; onGo: (id: string) => void }) {
  const t = useT();
  return (
    <section className="me-checks-bar" aria-label={t('studio/menu/checks_aria')}>
      {checks.length === 0 ? (
        <p className="ps-ok">{t('studio/menu/checks_ok')}</p>
      ) : (
        <details>
          <summary>{t('studio/menu/checks_count', { count: checks.length })}</summary>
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
        </details>
      )}
    </section>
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
