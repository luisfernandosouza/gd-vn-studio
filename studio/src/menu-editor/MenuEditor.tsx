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
import { ContextMenu, type MenuItem } from '../ui';
import { Canvas } from './Canvas';
import { Inspector } from './Inspector';
import { ScreensPanel } from './ScreensPanel';
import { SetEditor } from './SetEditor';
import { checkScreen, initialFocus, nextFocus, type Dir, type MenuCheck } from './checks';
import { changeElements, transferElements } from './edit';
import { ASPECTS, baseFrame, layoutScreen, type AspectId, type LayoutOptions } from './layout';
import { addElement, elementIdBase, findElement, fraction, newElement, screensOf, setElementField, selectedRef, setsOf, uniqueElementId, type ElementType, type Json } from './model';
import { localeText, runtimeTextIn } from './runtime-text';
import { elementClipboard, screenActions } from './screen-actions';
import { textFieldOf } from './text-field';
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
  const [picked, setSelected] = useState<string[]>([]);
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
  /** Muda a cada pedido do menu para escrever o texto do item escolhido na tela. */
  const [writeRequest, setWriteRequest] = useState(0);
  const [selectedSet, setSelectedSet] = useState<string | null>(null);

  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(0);
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target?.kind === 'ui') {
      setTab('screens');
      setScreenId(target.screenId);
      setSelected(target.elementId ? [target.elementId] : []);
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

  // o que foi desfeito ou excluído por outro caminho sai da seleção
  const selected = useMemo(() => (screen ? picked.filter((id) => findElement(screen, id)) : []), [screen, picked]);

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
    setSelected([]);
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

  const chosen = screen && selected.length === 1 ? selectedRef(screen, selected[0]!) : null;
  const actions = screen && !previewing ? screenActions({ doc, screen, run, selected, select: setSelected, rects: baseRects, options }) : null;

  const addOfType = (type: ElementType) => {
    if (!screen || !screenId) return;
    const id = uniqueElementId(screen, elementIdBase(type));
    // com um grupo escolhido, entra nele; com um item de grupo, logo depois do item
    const into = type === 'hotspot' ? null : chosen?.element.type === 'container' ? chosen.element : (chosen?.parent ?? null);
    const parentId = into ? String(into.id) : undefined;
    const index = into && chosen?.parent === into ? chosen.index + 1 : undefined;
    const element = newElement(type, id);
    // dois itens novos seguidos não nascem um em cima do outro
    const taken = (at: number): boolean => ((screen.elements ?? []) as Json[]).some((e) => Array.isArray(e.position) && e.position[0] === at && e.position[1] === at);
    let at = 0.5;
    while (at < 0.9 && taken(at)) at = fraction(at + 0.03);
    if (element.position) element.position = [at, at];
    if (run(addElement, { screenId, element, parentId, index })) setSelected([id]);
  };

  /** Atalhos de edição em qualquer lugar do editor, menos onde se digita: lá Ctrl+C e Delete são do texto. */
  const onEditKey = (e: ReactKeyboardEvent): void => {
    const target = e.target as Element;
    if (!actions || target.closest('input, textarea, select, [role="menu"]')) return;
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    const byKey: Record<string, () => void> = { c: actions.copy, x: actions.cut, v: actions.paste, d: actions.duplicate, a: actions.selectAll };
    const run = ctrl && !e.shiftKey ? byKey[e.key.toLowerCase()] : (e.key === 'Delete' || e.key === 'Backspace') && target.closest('.me-stage') ? actions.remove : undefined;
    if (!run) return;
    e.preventDefault();
    run();
  };
  const menuItems: MenuItem[] = actions
    ? [
        { id: 'text', label: t('studio/menu/edit_text'), shortcut: 'Enter', disabled: !chosen || !textFieldOf(chosen.element), onSelect: () => (setLocale(''), setWriteRequest((n) => n + 1)) },
        { id: 'cut', label: t('studio/menu/cut'), shortcut: 'Ctrl+X', disabled: !selected.length, onSelect: actions.cut, separatorBefore: true },
        { id: 'copy', label: t('studio/menu/copy'), shortcut: 'Ctrl+C', disabled: !selected.length, onSelect: actions.copy },
        { id: 'paste', label: t('studio/menu/paste'), shortcut: 'Ctrl+V', disabled: !elementClipboard.size(), onSelect: actions.paste },
        { id: 'duplicate', label: t('studio/scenes/duplicate'), shortcut: 'Ctrl+D', disabled: !selected.length, onSelect: actions.duplicate },
        { id: 'forward', label: t(chosen?.parent ? 'studio/menu/list_after' : 'studio/menu/bring_forward'), disabled: !actions.forward, onSelect: () => actions.forward?.(), separatorBefore: true },
        { id: 'backward', label: t(chosen?.parent ? 'studio/menu/list_before' : 'studio/menu/send_backward'), disabled: !actions.backward, onSelect: () => actions.backward?.() },
        { id: 'release', label: t('studio/menu/take_out'), disabled: !actions.release, onSelect: () => actions.release?.() },
        { id: 'all', label: t('studio/menu/select_all'), shortcut: 'Ctrl+A', onSelect: actions.selectAll, separatorBefore: true },
        { id: 'delete', label: t('studio/menu/delete'), shortcut: 'Delete', danger: true, disabled: !selected.length, onSelect: actions.remove },
      ]
    : [];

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
        <div className="me-columns" onKeyDown={onEditKey}>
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
                <ContextMenu label={t('studio/menu/item_menu')} items={menuItems} className="me-canvas-area" disabled={previewing}>
                  <Canvas
                    key={shownId}
                    doc={doc}
                    screen={screen}
                    measure={measure}
                    text={text}
                    runtimeText={runtimeText}
                    gallery={gallery}
                    conditional={conditional}
                    aspect={aspect}
                    selected={selected}
                    onSelect={setSelected}
                    onChange={(changes, { resize, coalesce }) => run(changeElements, { screenId: screen.id as string, changes, resize }, coalesce)}
                    onTransfer={(elementIds, to) => run(transferElements, { screenId: screen.id as string, elementIds, ...to })}
                    onText={(elementId, field, value) => run(setElementField, { screenId: screen.id as string, elementId, field, value: value || undefined })}
                    onTextStart={() => setLocale('')}
                    writeRequest={writeRequest}
                    viewState={viewState}
                    snap={snap}
                    safeArea={safe}
                    preview={previewing ? { focus, states, onActivate: activate, onKey: onPreviewKey } : undefined}
                  />
                </ContextMenu>
                <Checks checks={checks} onGo={(id) => setSelected([id])} />
              </>
            )}
          </div>

          {screen && screenId && !previewing ? (
            <Inspector doc={doc} screen={screen} run={run} selected={chosen} count={selected.length} actions={actions} rects={baseRects} viewState={viewState} onSelect={(id) => setSelected(id ? [id] : [])} onScreenDeleted={() => setScreenId(null)} />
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
