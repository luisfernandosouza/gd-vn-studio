import { galleryViewOf, hasGalleryGrid, screenListed } from './gallery-view';
import '../settings/settings.css';
import './menu-editor.css';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Command, DocumentStore, LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useDocumentSession } from '../document/session';
import { useDockRequest } from '../navigation/dock';
import { useReveal } from '../navigation/reveal';
import { testScreen } from '../../preview/test-screen';
import { CheckField, SelectField } from '../settings/fields';
import { ContextMenu, type MenuItem } from '../ui';
import type { PluginManifest } from '@vnstudio/plugin-schema';
import { Canvas, type CanvasHandle } from './Canvas';
import { Inspector, ManyForm } from './Inspector';
import { useSections } from './sections';
import { LayersPanel } from './LayersPanel';
import { Icon } from './icons';
import { drawOrder, markedIds } from './layers';
import type { LibraryItem } from './library';
import { LibraryPanel } from './LibraryPanel';
import { elementName, screenName, setName } from './names';
import { customizeScreen, PRESET_IDS, presetScreen, screenRank } from './preset-screens';
import { ScreensPanel, SetsPanel } from './ScreensPanel';
import { SetInspector } from './SetInspector';
import { docWithSet, onSet, SET_SCREEN } from './set-target';
import { checkScreen, initialFocus, nextFocus, type Dir, type MenuCheck } from './checks';
import { changeElements, setBackground, transferElements } from './edit';
import { ASPECTS, baseFrame, layoutScreen, type AspectId, type LayoutOptions } from './layout';
import { addElement, findElement, fraction, screensOf, setElementField, selectedRef, setsOf, type Json } from './model';
import { localeText, presetText, runtimeTextIn } from './runtime-text';
import { elementClipboard, screenActions } from './screen-actions';
import { textFieldOf } from './text-field';
import { useDoc, type Run } from './use-doc';
import { useMeasure } from './use-measure';
import { viewStates, type ViewState } from './view-state';

export interface MenuEditorProps {
  store?: DocumentStore;
  initialScreenId?: string;
  /** Manifestos dos plugins, para montar a tela “Minijogos” como o jogo. */
  manifests?: ReadonlyMap<string, PluginManifest>;
}

type Status = { kind: 'ok' | 'error'; text: string };

/** Editor de telas (UI Spec §9): telas e elementos à esquerda, a tela no meio, propriedades da seleção à direita. */
export function MenuEditor({ store: given, initialScreenId, manifests }: MenuEditorProps) {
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
  /** Tela de onde o autor entrou no cenário; ela aparece apagada por cima e é para onde "Concluir" volta. */
  const [setFrom, setSetFrom] = useState<string | null>(null);
  const [layerStates, setLayerStates] = useState<Record<string, string>>({});
  const [side, setSide] = useState<'list' | 'add'>('list');
  const sections = useSections();
  const canvas = useRef<CanvasHandle>(null);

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
      setSetFrom(null);
      setSelected([]);
    }
  }

  // as telas do jogo que o projeto ainda não tem; mudam pouco, e as miniaturas dependem de elas serem as mesmas
  const presetKey = doc ? JSON.stringify([doc.project.title, doc.project.default_locale, doc.project.gallery, Object.keys(doc.ui), Object.keys(doc.plugins)]) : '';
  const presets = useMemo(
    () => new Map(doc ? PRESET_IDS.filter((id) => !doc.ui[id]).flatMap((id): [string, Json][] => { const s = presetScreen(doc, id, manifests); return s ? [[id, s]] : []; }) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presetKey, manifests],
  );
  const screens = useMemo(() => (doc ? [...screensOf(doc).filter((s) => screenListed(doc, s)), ...presets.values()].sort((a, b) => screenRank(String(a.id)) - screenRank(String(b.id))) : []), [doc, presets]);
  const editingSet = tab === 'sets' && doc && selectedSet && doc.sets[selectedSet] ? selectedSet : null;
  /** O documento que a área de edição vê: com o cenário no lugar de uma tela, quando é ele que se edita. */
  const stageDoc = useMemo(() => (doc && editingSet ? docWithSet(doc, editingSet) : doc), [doc, editingSet]);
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

  /** O mesmo, para comandos da área de edição. */
  const runHere: Run = (command, args, coalesceKey) => run(editingSet ? onSet(command, editingSet) : command, args, coalesceKey);

  const shownId = tab === 'sets' ? (editingSet ? SET_SCREEN : null) : previewing && stack.length ? stack[stack.length - 1]! : screenId;
  const screen = (stageDoc && shownId ? (stageDoc.ui[shownId] ?? presets.get(shownId)) : null) ?? null;
  /** Tela que ainda é a do jogo: só vira do projeto com "Personalizar". */
  const fromGame = !editingSet && !!shownId && !doc?.ui[shownId] && presets.has(shownId);

  // o que foi desfeito ou excluído por outro caminho sai da seleção
  const selected = useMemo(() => (screen ? picked.filter((id) => findElement(screen, id)) : []), [screen, picked]);

  const defaultLocale = String(doc?.project.default_locale ?? '');
  const locales = useMemo(() => (doc ? [...new Set([defaultLocale, ...Object.keys(doc.locales)].filter(Boolean))] : []), [doc, defaultLocale]);
  const shownLocale = locale || defaultLocale;
  const text = useCallback(
    (e: Json, field: 'text' | 'label' | 'tooltip'): string => {
      const raw = (e[field] as string | undefined) ?? '';
      if (!doc || !shownId || shownId === SET_SCREEN || shownLocale === defaultLocale) return raw;
      // como no jogo: a tradução do projeto, a que vem com o jogo ou o texto do arquivo
      const key = `ui/${shownId}/${String(e.id)}${field === 'tooltip' ? '/tooltip' : ''}`;
      return localeText(doc, shownLocale, key) ?? presetText(shownLocale, key) ?? raw;
    },
    [doc, shownId, shownLocale, defaultLocale],
  );
  const runtimeText = useMemo(() => (doc ? runtimeTextIn(doc, shownLocale) : undefined), [doc, shownLocale]);
  const gallery = useMemo(() => (doc ? galleryViewOf(doc, unlockAll) : undefined), [doc, unlockAll]);
  const options = useMemo<LayoutOptions>(() => ({ measure, text, runtimeText }), [measure, text, runtimeText]);
  const checks = useMemo(() => (doc && screen && !editingSet && !fromGame ? checkScreen(doc, screen, options) : []), [doc, screen, options, editingSet, fromGame]);
  const baseRects = useMemo(() => (stageDoc && screen ? layoutScreen(stageDoc, screen, baseFrame(stageDoc), options) : new Map()), [stageDoc, screen, options]);

  if (!store || !doc || !stageDoc) return null;
  const screenOf = (id: string): Json | undefined => doc.ui[id] ?? presets.get(id);

  const openScreen = (id: string): void => {
    setScreenId(id);
    setSelected([]);
    setStatus(null);
    if (previewing) startPreview(false);
  };
  const openSet = (id: string | null, from: string | null): void => {
    if (previewing) startPreview(false);
    setTab('sets');
    setSelectedSet(id);
    setSetFrom(from);
    setLayerStates({});
    setSelected([]);
    setStatus(null);
  };
  const leaveSet = (to: string | null): void => {
    setTab('screens');
    setSetFrom(null);
    setSelected([]);
    setStatus(null);
    if (to) setScreenId(to);
  };
  const startPreview = (on: boolean): void => {
    setPreviewing(on);
    setMessage(null);
    setStates({});
    if (on && screenId && screenOf(screenId)) {
      setStack([screenId]);
      setFocus(initialFocus(doc, screenOf(screenId)!, aspect, options));
    } else setStack([]);
  };

  const goTo = (id: string) => {
    const target = screenOf(id);
    if (!target) return setMessage(t('studio/menu/err_no_screen', { id: id }));
    setStack((s) => [...s, id]);
    setFocus(initialFocus(doc, target, aspect, options));
  };
  const goBack = () => {
    if (stack.length < 2) return setMessage(t('studio/menu/err_no_prev'));
    const next = stack.slice(0, -1);
    setStack(next);
    setFocus(initialFocus(doc, screenOf(next[next.length - 1]!)!, aspect, options));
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
  const actions = screen && !previewing && !fromGame ? screenActions({ doc: stageDoc, screen, run: runHere, selected, select: setSelected, rects: baseRects, options, groupName: t('studio/menu/free_group') }) : null;
  const locked = screen ? markedIds(screen, 'locked') : new Set<string>();
  const chosenLocked = selected.length > 0 && selected.every((id) => locked.has(id));

  /** Põe um item da biblioteca na tela: no ponto da janela em que foi solto ou, com um clique, no lugar que a seleção sugere. */
  const addItem = (item: LibraryItem, at?: [number, number]): void => {
    if (!screen || !actions) return;
    const here = String(screen.id);
    if ('background' in item.adds) return void run(setBackground, { screenId: here, ...item.adds.background });
    const element = item.adds.element(screen);
    const add = (e: Json, parentId?: string, index?: number): void => void (runHere(addElement, { screenId: here, element: e, parentId, index }) && setSelected([String(e.id)]));
    if (at) {
      const placed = canvas.current?.place(element, ...at);
      if (placed) add(placed.element, placed.parentId, placed.index);
      return;
    }
    // com uma lista escolhida, entra nela; com um item de lista, logo depois do item
    const into = element.type === 'hotspot' || element.type === 'layer' ? null : chosen?.element.type === 'container' ? chosen.element : (chosen?.parent ?? null);
    // dois itens novos seguidos não nascem um em cima do outro
    const taken = (n: number): boolean => ((screen.elements ?? []) as Json[]).some((e) => Array.isArray(e.position) && e.position[0] === n && e.position[1] === n);
    let spot = 0.5;
    while (spot < 0.9 && taken(spot)) spot = fraction(spot + 0.03);
    if (element.position) element.position = [spot, spot];
    add(element, into ? String(into.id) : undefined, into && chosen?.parent === into ? chosen.index + 1 : undefined);
  };
  const customize = (): void => {
    if (screen && fromGame && run(customizeScreen, { screen })) setStatus({ kind: 'ok', text: t('studio/menu/customized', { id: screenName(screen, t) }) });
  };

  /** Atalhos de edição em qualquer lugar do editor, menos onde se digita: lá Ctrl+C e Delete são do texto. */
  const onEditKey = (e: ReactKeyboardEvent): void => {
    const target = e.target as Element;
    if (!actions || target.closest('input, textarea, select, [role="menu"]')) return;
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    const key = e.key.toLowerCase();
    const byKey: Record<string, (() => void) | null> = { c: actions.copy, x: actions.cut, v: actions.paste, d: actions.duplicate, a: actions.selectAll, g: actions.group };
    let act: (() => void) | null | undefined;
    if (ctrl) act = e.shiftKey ? (key === 'g' ? actions.ungroup : undefined) : byKey[key];
    else if (key === ']') act = actions.forward;
    else if (key === '[') act = actions.backward;
    else if ((e.key === 'Delete' || e.key === 'Backspace') && target.closest('.me-stage, .me-tree')) act = chosenLocked ? () => setStatus({ kind: 'ok', text: t('studio/menu/locked_note') }) : actions.remove;
    if (act === undefined) return;
    e.preventDefault();
    act?.();
  };
  const allMarked = (key: 'locked' | 'hidden'): boolean => !!screen && selected.length > 0 && selected.every((id) => (findElement(screen, id)?.element.editor as Json | undefined)?.[key]);
  const menuItems: MenuItem[] = actions
    ? [
        { id: 'text', label: t('studio/menu/edit_text'), shortcut: 'Enter', disabled: !chosen || chosenLocked || !textFieldOf(chosen.element), onSelect: () => (setLocale(''), setWriteRequest((n) => n + 1)) },
        { id: 'cut', label: t('studio/menu/cut'), shortcut: 'Ctrl+X', disabled: !selected.length, onSelect: actions.cut, separatorBefore: true },
        { id: 'copy', label: t('studio/menu/copy'), shortcut: 'Ctrl+C', disabled: !selected.length, onSelect: actions.copy },
        { id: 'paste', label: t('studio/menu/paste'), shortcut: 'Ctrl+V', disabled: !elementClipboard.size(), onSelect: actions.paste },
        { id: 'duplicate', label: t('studio/scenes/duplicate'), shortcut: 'Ctrl+D', disabled: !selected.length, onSelect: actions.duplicate },
        { id: 'group', label: t('studio/menu/group_do'), shortcut: 'Ctrl+G', disabled: !actions.group, onSelect: () => actions.group?.(), separatorBefore: true },
        { id: 'ungroup', label: t('studio/menu/ungroup'), shortcut: 'Ctrl+Shift+G', disabled: !actions.ungroup, onSelect: () => actions.ungroup?.() },
        { id: 'forward', label: t(chosen?.parent ? 'studio/menu/list_after' : 'studio/menu/bring_forward'), shortcut: ']', disabled: !actions.forward, onSelect: () => actions.forward?.(), separatorBefore: true },
        { id: 'backward', label: t(chosen?.parent ? 'studio/menu/list_before' : 'studio/menu/send_backward'), shortcut: '[', disabled: !actions.backward, onSelect: () => actions.backward?.() },
        { id: 'release', label: t('studio/menu/take_out'), disabled: !actions.release, onSelect: () => actions.release?.() },
        { id: 'lock', label: t(allMarked('locked') ? 'studio/menu/unlock' : 'studio/menu/lock'), disabled: !selected.length, onSelect: () => actions.mark(selected, 'locked', !allMarked('locked')), separatorBefore: true },
        { id: 'hide', label: t(allMarked('hidden') ? 'studio/menu/show' : 'studio/menu/hide'), disabled: !selected.length, onSelect: () => actions.mark(selected, 'hidden', !allMarked('hidden')) },
        { id: 'all', label: t('studio/menu/select_all'), shortcut: 'Ctrl+A', onSelect: actions.selectAll, separatorBefore: true },
        { id: 'delete', label: t('studio/menu/delete'), shortcut: 'Delete', danger: true, disabled: !selected.length || chosenLocked, onSelect: actions.remove },
      ]
    : [];

  const testInGame = async (): Promise<void> => {
    const tested = editingSet ? setFrom : screenId;
    if (!tested) return;
    useDockRequest.getState().open('preview');
    setStatus({ kind: 'ok', text: t('studio/menu/test_opening') });
    const r = await testScreen(store, tested);
    setStatus(
      r.result === 'shown'
        ? { kind: 'ok', text: t('studio/menu/test_shown', { id: screenName(screenOf(tested) ?? { id: tested }, t) }) }
        : { kind: 'error', text: r.result === 'no_preview' ? t('studio/scene/test_no_preview') : t('studio/menu/test_failed', { detail: r.detail }) },
    );
  };

  return (
    <section className="menu-editor" aria-labelledby="me-title">
      <div className="me-head">
        <h2 id="me-title">{t('studio/menu/title')}</h2>
        <div role="tablist" aria-label={t('studio/menu/what_to_edit')} className="me-tabs">
          <button type="button" role="tab" aria-selected={tab === 'screens'} onClick={() => tab !== 'screens' && leaveSet(null)}>
            {t('studio/menu/tab_screens')}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'sets'} onClick={() => tab !== 'sets' && openSet(selectedSet, null)}>
            {t('studio/menu/tab_sets')}
          </button>
        </div>
        {status && (
          <p className="me-status" role={status.kind === 'error' ? 'alert' : 'status'}>
            {status.text}
          </p>
        )}
        {screen && (tab === 'screens' ? screenId : setFrom) && (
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

      <div className="me-columns" onKeyDown={onEditKey}>
          <aside className="me-side">
            <div className="me-side-top">
              <div role="tablist" aria-label={t('studio/menu/side_tabs')} className="me-tabs">
                <button type="button" role="tab" aria-selected={side === 'list'} onClick={() => setSide('list')}>
                  {t('studio/menu/side_list')}
                </button>
                <button type="button" role="tab" aria-selected={side === 'add'} onClick={() => setSide('add')}>
                  {t('studio/menu/side_add')}
                </button>
              </div>
              <div className="me-side-scroll">
                {side === 'add' ? (
                  screen && actions ? (
                    <LibraryPanel doc={doc} screen={screen} measure={measure} onAdd={addItem} onDrag={(item, x, y) => canvas.current?.hover('element' in item.adds ? item.adds.element(screen) : { type: 'layer' }, x, y) ?? false} onDrop={(item, x, y) => addItem(item, [x, y])} onCancel={() => canvas.current?.leave()} />
                  ) : (
                    <p className="ps-desc">{t(fromGame ? 'studio/menu/add_customize' : tab === 'sets' ? 'studio/menu/pick_set' : 'studio/menu/pick_screen')}</p>
                  )
                ) : tab === 'sets' ? (
                  <SetsPanel doc={doc} sets={setsOf(doc)} setId={selectedSet} run={run} measure={measure} onOpen={(id) => openSet(id, null)} />
                ) : (
                  <ScreensPanel doc={doc} screens={screens} preset={new Set(presets.keys())} screenId={screenId} run={run} measure={measure} runtimeText={runtimeText} onOpen={openScreen} />
                )}
              </div>
            </div>
            {screen && (
              <ContextMenu label={t('studio/menu/item_menu')} items={menuItems} className="me-side-bottom" disabled={!actions}>
                <LayersPanel key={editingSet ?? shownId} screen={screen} selected={selected} onSelect={setSelected} actions={actions}>
                  {!editingSet && <BackdropRows doc={doc} screen={screen} onEdit={fromGame || previewing ? null : (id) => openSet(id, String(screen.id))} />}
                </LayersPanel>
              </ContextMenu>
            )}
          </aside>

          <div className="me-center">
            {!screen && <p className="ps-desc me-empty">{t(tab === 'sets' ? 'studio/menu/pick_set' : 'studio/menu/pick_screen')}</p>}
            {screen && shownId && (
              <>
                <div className="me-toolbar" role="toolbar" aria-label={t('studio/menu/canvas')}>
                  <SelectField label={t('studio/menu/aspect')} value={aspect} options={ASPECTS.map((a) => ({ value: a.id, label: a.id === 'portrait' ? t('studio/menu/aspect_portrait') : a.label }))} onChange={(v) => setAspect(v as AspectId)} />
                  {!editingSet && (
                    <>
                      <SelectField label={t('studio/menu/button_state')} value={viewState} options={viewStates().map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => setViewState(v as ViewState)} />
                      <SelectField label={t('studio/menu/preview_locale')} value={shownLocale} options={locales.map((l) => ({ value: l, label: l }))} onChange={setLocale} />
                    </>
                  )}
                  <CheckField label={t('studio/menu/snap')} checked={snap} onChange={setSnap} />
                  <CheckField label={t('studio/menu/safe')} checked={safe} onChange={setSafe} />
                  {!editingSet && <CheckField label={t('studio/menu/conditional')} checked={conditional} onChange={setConditional} />}
                  {hasGalleryGrid(screen) && <CheckField label={t('studio/menu/unlock_all')} checked={unlockAll} onChange={setUnlockAll} />}
                  {!editingSet && <CheckField label={t('studio/menu/live_preview')} checked={previewing} onChange={startPreview} />}
                </div>
                {fromGame && !previewing && (
                  <div className="me-banner" role="note">
                    <span>{t('studio/menu/game_screen')}</span>
                    <button type="button" className="me-primary" onClick={customize}>
                      {t('studio/menu/customize')}
                    </button>
                  </div>
                )}
                {editingSet && (
                  <div className="me-banner" role="note">
                    <span>{setFrom ? t('studio/menu/set_editing_from', { id: setName(doc.sets[editingSet]!), screen: screenName(screenOf(setFrom) ?? { id: setFrom }, t) }) : t('studio/menu/set_editing', { id: setName(doc.sets[editingSet]!) })}</span>
                    {setFrom && (
                      <button type="button" className="me-primary" onClick={() => leaveSet(setFrom)}>
                        {t('studio/menu/done')}
                      </button>
                    )}
                  </div>
                )}
                {previewing && (
                  <p className="ps-desc me-preview-help" role="status">
                    {t('studio/menu/preview_help', { id: screenName(screen, t) })} {message}
                  </p>
                )}
                {previewing && <GamepadInput onInput={press} />}
                <ContextMenu label={t('studio/menu/item_menu')} items={menuItems} className="me-canvas-area" disabled={!actions}>
                  <Canvas
                    key={editingSet ?? shownId}
                    ref={canvas}
                    readOnly={fromGame}
                    over={editingSet && setFrom ? (screenOf(setFrom) ?? null) : null}
                    layerStates={editingSet ? layerStates : undefined}
                    doc={stageDoc}
                    screen={screen}
                    measure={measure}
                    text={text}
                    runtimeText={runtimeText}
                    gallery={gallery}
                    conditional={conditional}
                    aspect={aspect}
                    selected={selected}
                    onSelect={setSelected}
                    onChange={(changes, { resize, coalesce }) => runHere(changeElements, { screenId: screen.id as string, changes, resize }, coalesce)}
                    onTransfer={(elementIds, to) => runHere(transferElements, { screenId: screen.id as string, elementIds, ...to })}
                    onText={(elementId, field, value) => runHere(setElementField, { screenId: screen.id as string, elementId, field, value: value || undefined })}
                    onTextStart={() => setLocale('')}
                    writeRequest={writeRequest}
                    viewState={viewState}
                    snap={snap}
                    safeArea={safe}
                    preview={previewing ? { focus, states, onActivate: activate, onKey: onPreviewKey } : undefined}
                  />
                </ContextMenu>
                {!editingSet && !fromGame && <Checks checks={checks} name={(id) => elementName(findElement(screen, id)?.element ?? { id }, t)} onGo={(id) => setSelected([id])} />}
              </>
            )}
          </div>

          <aside className="me-inspector" aria-label={t('studio/menu/properties')}>
            {screen && editingSet && actions && (selected.length > 1 ? <ManyForm count={selected.length} actions={actions} /> : <SetInspector doc={doc} set={doc.sets[editingSet]!} item={chosen?.element ?? null} run={run} actions={actions} rects={baseRects} locked={chosenLocked} sections={sections} states={layerStates} onState={(id, state) => setLayerStates({ ...layerStates, [id]: state })} onDeleted={() => leaveSet(setFrom)} />)}
            {screen && fromGame && !previewing && (
              <div role="group" aria-label={t('studio/menu/screen_aria', { id: screenName(screen, t) })}>
                <h3>{t('studio/menu/screen_aria', { id: screenName(screen, t) })}</h3>
                <p className="ps-desc">{t('studio/menu/customize_note')}</p>
              </div>
            )}
            {screen && !editingSet && actions && (
              <Inspector doc={doc} screen={screen} run={run} selected={chosen} count={selected.length} actions={actions} rects={baseRects} viewState={viewState} sections={sections} locked={chosenLocked} onSelect={(id) => setSelected(id ? [id] : [])} onScreenDeleted={() => setSelected([])} />
            )}
          </aside>
        </div>
    </section>
  );
}

/** O fundo da tela, depois dos itens: o cenário com as camadas travadas, a imagem única ou nada. */
function BackdropRows({ doc, screen, onEdit }: { doc: LogicalDocument; screen: Json; onEdit: ((setId: string) => void) | null }) {
  const t = useT();
  const set = !screen.background && typeof screen.set === 'string' ? doc.sets[screen.set] : undefined;
  const layers = set ? drawOrder((set.layers ?? []) as Json[]).reverse() : [];
  return (
    <div className="me-backdrop">
      <div className="me-side-head">
        <span>{set ? t('studio/menu/layer_set', { id: setName(set) }) : screen.background ? t('studio/menu/layer_back', { id: String(screen.background) }) : t('studio/menu/layer_none')}</span>
        {set && onEdit && (
          <button type="button" onClick={() => onEdit(String(set.id))}>
            {t('studio/menu/edit_set')}
          </button>
        )}
      </div>
      {layers.map((l) => (
        <div key={String(l.id)} className="me-layer-row me-dim" title={String(l.id)}>
          <span className="me-fold" />
          <Icon name="layer" />
          <span className="me-layer-name">{elementName({ ...l, type: 'layer' }, t)}</span>
          <Icon name="lock" />
        </div>
      ))}
    </div>
  );
}

/** Avisos da tela numa linha que abre: a contagem fica sempre à vista sem tirar espaço da área de edição. */
function Checks({ checks, name, onGo }: { checks: MenuCheck[]; name: (id: string) => string; onGo: (id: string) => void }) {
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
                  {t('studio/menu/go_to', { id: name(c.elementId) })}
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
