import './story.css';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { createChapter, linearStory, moveChapter, placeScene } from '../chapter-manager/commands';
import { resolveScheduling, type Scheduling } from '../chapter-manager/model';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { createScene, runCommand } from '../scene-editor/commands';
import type { Json } from '../scene-editor/nodes';
import { ContextMenu, Notice, type MenuItem } from '../ui';
import type { Problem } from '../validation/engine';
import { useValidationSession } from '../validation/session';
import { linksBrokenByMove } from './links';
import { ChapterNameInput, SceneNameInput } from './NameInput';
import { rememberSelection, storySelection } from './selection';
import { orderedChapters, orderedScenes, type SceneEntry } from './structure';
import { openInEditor, useSceneMenu } from './use-scene-menu';

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Distância, em pixels, para um clique virar arraste. */
const DRAG_THRESHOLD = 4;
const GLOBAL = '';

/** Perto da borda, a lista rola para o arraste alcançar o resto. */
function scrollNearEdge(list: HTMLElement | null | undefined, y: number): void {
  if (!list) return;
  const box = list.getBoundingClientRect();
  if (y < box.top + 24) list.scrollTop -= 12;
  else if (y > box.bottom - 24) list.scrollTop += 12;
}

interface ChapterRow {
  kind: 'chapter';
  key: string;
  /** `null` = cenas sem capítulo. */
  id: string | null;
  title: string;
  count: number;
  open: boolean;
  /** Posição entre os capítulos (0…). */
  at: number;
}
interface SceneRow {
  kind: 'scene';
  key: string;
  id: string;
  scene: SceneEntry;
  /** Posição entre as cenas do capítulo. */
  at: number;
}
type Row = ChapterRow | SceneRow;

type Drop = { key: string; side: 'before' | 'after' | 'inside'; run: () => void };
interface Drag {
  y: number;
  row: Row;
  moved: boolean;
  drop: Drop | null;
}

export interface StoryTreeProps {
  store: DocumentStore;
  here: 'editor' | 'chapters';
  /** Cena aberta (ou marcada). */
  sceneId: string | undefined;
  /** Em Capítulos e cenas, o capítulo à vista (`null` = sem capítulo). */
  chapterId?: string | null;
  onScene: (id: string) => void;
  onChapter: (id: string | null) => void;
  /** Roda uma ação do autor e mostra o erro, se houver, onde a tela mostra os dela. */
  run: (fn: () => void) => void;
}

const NONE = createStore(() => ({ problems: [] as readonly Problem[] }));

/** Capítulos e cenas que o jogo nunca mostra, segundo a última validação (W026 e W027). */
function useNeverPlays(): ReadonlySet<string> {
  const controller = useValidationSession((s) => s.controller);
  const problems = useStore(controller?.store ?? NONE, (s) => s.problems as readonly Problem[]);
  return useMemo(() => new Set(problems.flatMap((p) => (p.code === 'W026' && p.target.kind === 'chapter' ? [p.target.chapterId] : p.code === 'W027' && p.target.kind === 'scene' ? [p.target.sceneId] : []))), [problems]);
}

/**
 * Capítulos e cenas do projeto em árvore (Req §15.2), igual no Editor de cenas e em Capítulos e cenas: recolher, buscar,
 * ver de relance o papel de cada cena, criar, renomear, mover por arraste ou teclado e o menu de cada item.
 */
export function StoryTree({ store, here, sceneId, chapterId, onScene, onChapter, run }: StoryTreeProps) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const never = useNeverPlays();
  const [query, setQuery] = useState('');
  const [closed, setClosedState] = useState<ReadonlySet<string>>(() => storySelection(store).closed ?? new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [notice, setNotice] = useState(false);
  const tree = useRef<HTMLUListElement>(null);
  /** Linha que recebe o foco depois de uma ação que a mudou de lugar ou fechou o campo de nome. */
  const [refocus, setRefocus] = useState<{ key: string } | null>(null);
  const dragged = useRef(false);

  const chapters = useMemo(() => orderedChapters(doc), [doc]);
  const scenes = useMemo(() => orderedScenes(doc), [doc]);
  const searching = query.trim() !== '';
  const rows = useMemo<Row[]>(() => {
    const q = fold(query.trim());
    const out: Row[] = [];
    [...chapters, { id: GLOBAL, title: t('studio/scenes/global') }].forEach((c, at) => {
      const mine = scenes.filter((s) => (c.id === GLOBAL ? s.chapter === null || !doc.chapters[s.chapter] : s.chapter === c.id));
      const all = !q || fold(c.title).includes(q);
      const shown = all ? mine : mine.filter((s) => fold(s.title).includes(q));
      // "sem capítulo" só aparece quando há alguma; capítulo vazio aparece sempre, para receber cenas
      if ((q && !all && shown.length === 0) || (c.id === GLOBAL && mine.length === 0 && chapters.length > 0)) return;
      const key = `c:${c.id}`;
      const open = searching || !closed.has(key);
      out.push({ kind: 'chapter', key, id: c.id === GLOBAL ? null : c.id, title: c.title, count: mine.length, open, at });
      if (open) for (const s of shown) out.push({ kind: 'scene', key: `s:${s.id}`, id: s.id, scene: s, at: mine.indexOf(s) });
    });
    return out;
  }, [chapters, scenes, doc.chapters, closed, query, searching, t]);

  const menu = useSceneMenu({ store, chapters, here, run, onRename: (id) => setRenaming(`s:${id}`), onDuplicated: onScene });
  const setClosed = (next: ReadonlySet<string>): void => {
    setClosedState(next);
    rememberSelection(store, { closed: next });
  };
  const toggle = (r: ChapterRow): void => {
    const next = new Set(closed);
    if (!next.delete(r.key)) next.add(r.key);
    setClosed(next);
  };
  const isOn = (r: Row): boolean => (r.kind === 'scene' ? r.id === sceneId : here === 'chapters' && r.id === chapterId);
  const current = rows.find((r) => r.key === active) ?? rows.find((r) => r.kind === 'scene' && r.id === sceneId) ?? rows.find(isOn) ?? rows[0];

  // a cena aberta fica à vista: abre o capítulo dela e rola a lista
  const sceneChapter = scenes.find((s) => s.id === sceneId)?.chapter;
  const [shownScene, setShownScene] = useState<string | undefined>();
  if (sceneId !== shownScene) {
    setShownScene(sceneId);
    const key = `c:${sceneChapter ?? GLOBAL}`;
    if (sceneId && closed.has(key)) setClosedState(new Set([...closed].filter((k) => k !== key)));
  }
  const node = (key: string): HTMLElement | null => tree.current?.querySelector<HTMLElement>(`[data-row="${key}"]`) ?? null;
  useEffect(() => {
    if (sceneId) tree.current?.querySelector(`[data-row="s:${sceneId}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [sceneId]);
  useEffect(() => {
    if (refocus && !renaming) tree.current?.querySelector<HTMLElement>(`[data-row="${refocus.key}"]`)?.focus();
  }, [refocus, renaming]);

  const focusRow = (r: Row | undefined): void => {
    if (!r) return;
    setActive(r.key);
    node(r.key)?.focus();
  };
  const choose = (r: Row): void => {
    setActive(r.key);
    if (r.kind === 'scene') onScene(r.id);
    else if (here === 'chapters') onChapter(r.id);
    else toggle(r);
  };

  // ------------------------------------------------------------------ criar

  const newScene = (chapter: string | null): void =>
    run(() => {
      const id = uuidv7();
      runCommand(store, createScene, { id, chapter, title: t('studio/scene/default_title'), firstNodeId: uuidv7() });
      onScene(id);
      setRenaming(`s:${id}`);
    });
  const newChapter = (): void =>
    run(() => {
      const id = uuidv7();
      runCommand(store, createChapter, { id, title: t('studio/chapters/default_title') });
      if (here === 'chapters') onChapter(id);
      setRenaming(`c:${id}`);
    });
  const target = here === 'chapters' ? chapterId : (sceneChapter ?? (sceneId ? null : undefined));

  // ------------------------------------------------------------------ mover

  const place = (scene: SceneEntry, chapter: string | null, beforeId: string | null): void => {
    // outra cena ficaria sem poder chamar esta: a pergunta de sempre, e a cena vai para o fim do capítulo
    if (chapter !== scene.chapter && linksBrokenByMove(doc, new Set([scene.id]), chapter).length > 0) menu.move(scene.id, chapter);
    else run(() => runCommand(store, placeScene, { sceneId: scene.id, chapter, beforeId, sameChapter: chapter === scene.chapter }));
  };
  const reorderChapter = (id: string, toIndex: number): void =>
    run(() => {
      // sem uma sequência simples, a ordem da lista não muda o que toca depois: diz isso em vez de fingir
      setNotice(!linearStory(doc));
      runCommand(store, moveChapter, { chapterId: id, toIndex });
    });
  /** Uma posição para cima ou para baixo entre os irmãos. */
  const step = (r: Row, dir: -1 | 1): (() => void) | undefined => {
    if (r.kind === 'chapter') {
      if (r.id === null || !chapters[r.at + dir]) return undefined;
      return () => {
        setRefocus({ key: r.key });
        reorderChapter(r.id as string, r.at + dir);
      };
    }
    const mine = scenes.filter((s) => s.chapter === r.scene.chapter);
    if (!mine[r.at + dir]) return undefined;
    return () => {
      setRefocus({ key: r.key });
      place(r.scene, r.scene.chapter, (dir < 0 ? mine[r.at - 1] : mine[r.at + 2])?.id ?? null);
    };
  };

  const down = (r: Row, e: PointerEvent): void => {
    dragged.current = false;
    if (e.button !== 0 || (e.target as Element).closest('button, input')) return;
    setDrag({ y: e.clientY, row: r, moved: false, drop: null });
  };
  const move = (e: PointerEvent): void => {
    if (drag && e.buttons === 0) return setDrag(null);
    if (!drag || (!drag.moved && Math.abs(e.clientY - drag.y) < DRAG_THRESHOLD)) return;
    if (!drag.moved) e.currentTarget.setPointerCapture?.(e.pointerId);
    scrollNearEdge(tree.current?.parentElement, e.clientY);
    setDrag({ ...drag, moved: true, drop: dropAt(e.clientY, drag.row) });
  };
  const dropAt = (y: number, dragged: Row): Drop | null => {
    const boxes = rows.map((r) => ({ r, box: node(r.key)?.getBoundingClientRect() }));
    const hit = boxes.find(({ box }) => box && y < box.bottom) ?? boxes[boxes.length - 1];
    if (!hit?.box) return null;
    const { r, box } = hit;
    const upper = y < box.top + box.height / 2;
    if (dragged.kind === 'chapter') {
      if (dragged.id === null) return null;
      // sobre uma cena, vale o capítulo dela: capítulos não se encaixam dentro de outros
      const over = r.kind === 'chapter' ? r : (rows.slice(0, rows.indexOf(r)).reverse().find((x) => x.kind === 'chapter') as ChapterRow);
      const before = r.kind === 'chapter' && upper;
      const to = Math.min(chapters.length, over.at + (before ? 0 : 1));
      const from = dragged.at;
      const index = to > from ? to - 1 : to;
      return index === from ? null : { key: r.key, side: before ? 'before' : 'after', run: () => reorderChapter(dragged.id as string, index) };
    }
    if (r.kind === 'chapter') {
      const first = scenes.find((s) => s.chapter === r.id && s.id !== dragged.id)?.id ?? null;
      return { key: r.key, side: 'inside', run: () => place(dragged.scene, r.id, r.open ? first : null) };
    }
    if (r.id === dragged.id) return null;
    const mine = scenes.filter((s) => s.chapter === r.scene.chapter && s.id !== dragged.id);
    const at = mine.findIndex((s) => s.id === r.id);
    return { key: r.key, side: upper ? 'before' : 'after', run: () => place(dragged.scene, r.scene.chapter, (upper ? mine[at] : mine[at + 1])?.id ?? null) };
  };
  const up = (): void => {
    if (!drag) return;
    setDrag(null);
    // o clique que o navegador manda ao soltar não é um clique
    dragged.current = drag.moved;
    if (drag.moved) setTimeout(() => (dragged.current = false));
    if (drag.drop) {
      setActive(drag.row.key);
      drag.drop.run();
    }
  };

  // ------------------------------------------------------------------ menu e teclado

  const itemsFor = (r: Row | undefined): MenuItem[] => {
    if (!r) return [];
    const order: MenuItem[] = [
      { id: 'up', label: t('studio/tree/up'), shortcut: 'Alt+↑', separatorBefore: true, disabled: !step(r, -1), onSelect: () => step(r, -1)?.() },
      { id: 'down', label: t('studio/tree/down'), shortcut: 'Alt+↓', disabled: !step(r, 1), onSelect: () => step(r, 1)?.() },
    ];
    if (r.kind === 'scene') return menu.itemsFor(r.scene, order);
    return [
      { id: 'new-scene', label: t('studio/tree/new_scene_here'), onSelect: () => newScene(r.id) },
      ...(r.id !== null
        ? [
            ...(here === 'editor' ? [{ id: 'settings', label: t('studio/tree/chapter_settings'), onSelect: () => onChapter(r.id) }] : []),
            { id: 'rename', label: t('studio/scenes/rename'), onSelect: () => setRenaming(r.key) },
            ...order,
          ]
        : []),
    ];
  };
  const keyDown = (r: Row, e: KeyboardEvent): void => {
    if (e.target !== e.currentTarget) return;
    const i = rows.indexOf(r);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) step(r, e.key === 'ArrowUp' ? -1 : 1)?.();
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === 'ArrowDown') focusRow(rows[i + 1]);
    else if (e.key === 'ArrowUp') focusRow(rows[i - 1]);
    else if (e.key === 'Home') focusRow(rows[0]);
    else if (e.key === 'End') focusRow(rows[rows.length - 1]);
    else if (e.key === 'ArrowRight') {
      if (r.kind === 'chapter' && !r.open) toggle(r);
      else if (r.kind === 'chapter') focusRow(rows[i + 1]);
    } else if (e.key === 'ArrowLeft') {
      if (r.kind === 'chapter' && r.open) toggle(r);
      else if (r.kind === 'scene') focusRow(rows.slice(0, i).reverse().find((x) => x.kind === 'chapter'));
    } else if (e.key === 'Enter' || e.key === ' ') choose(r);
    else if (e.key === 'F2' && r.id !== null) setRenaming(r.key);
    else if (e.key === 'Delete' && r.kind === 'scene') menu.remove(r.id);
    else if (e.key === 'Escape' && drag) setDrag(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const doneRenaming = (key: string) => (): void => {
    setRenaming(null);
    setRefocus({ key });
  };

  const marks = (r: Row): { icon: string; text: string }[] => {
    if (r.kind === 'chapter') {
      return [
        ...(r.id !== null && (doc.project as Json).start_chapter === r.id ? [{ icon: '▶', text: t('studio/tree/start_chapter') }] : []),
        ...(r.id !== null && never.has(r.id) ? [{ icon: '⚠', text: t('studio/tree/never') }] : []),
      ];
    }
    const s = doc.scenes[r.id] as Json;
    const sched = resolveScheduling(s.scheduling as Scheduling | undefined);
    const entry = r.scene.chapter !== null && (doc.chapters[r.scene.chapter] as Json | undefined)?.entry_scene === r.id;
    return [
      ...(entry ? [{ icon: '▶', text: t('studio/tree/entry') }] : []),
      ...(sched.mode === 'manual' && !entry ? [{ icon: '↪', text: t('studio/tree/manual') }] : []),
      ...(sched.mode === 'scheduled' && sched.max_plays !== 1 ? [{ icon: '↻', text: t('studio/tree/repeats') }] : []),
      ...(never.has(r.id) ? [{ icon: '⚠', text: t('studio/tree/never') }] : []),
    ];
  };
  const openKeys = rows.filter((r): r is ChapterRow => r.kind === 'chapter');
  const allClosed = openKeys.length > 0 && openKeys.every((r) => closed.has(r.key));

  return (
    <div className="st-panel">
      <div className="st-head">
        <input type="search" aria-label={t('studio/tree/search')} placeholder={t('studio/tree/search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="st-icon" disabled={searching} title={t(allClosed ? 'studio/tree/expand_all' : 'studio/tree/collapse_all')} aria-label={t(allClosed ? 'studio/tree/expand_all' : 'studio/tree/collapse_all')} onClick={() => setClosed(allClosed ? new Set() : new Set(openKeys.map((r) => r.key)))}>
          <span aria-hidden="true">{allClosed ? '⊞' : '⊟'}</span>
        </button>
      </div>
      {menu.dialog}
      {notice && (
        <Notice closeLabel={t('studio/scene/err/close')} onClose={() => setNotice(false)}>
          {t('studio/tree/order_only')}
        </Notice>
      )}
      <ContextMenu className="st-scroll" label={current ? t('studio/scenes/actions', { title: current.kind === 'scene' ? current.scene.title : current.title }) : ''} items={itemsFor(current)}>
        {searching && rows.length === 0 && <p className="st-empty">{t('studio/tree/none')}</p>}
        <ul ref={tree} role="tree" aria-label={t('studio/chapters/title')} className="st-tree" onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
          {rows.map((r) => {
            const title = r.kind === 'scene' ? r.scene.title : r.title;
            const badges = marks(r);
            const drop = drag?.drop?.key === r.key ? drag.drop.side : null;
            return (
              <li
                key={r.key}
                role="treeitem"
                data-row={r.key}
                aria-level={r.kind === 'chapter' ? 1 : 2}
                aria-selected={isOn(r)}
                aria-expanded={r.kind === 'chapter' ? r.open : undefined}
                aria-label={[title, ...(r.kind === 'chapter' ? [t('studio/tree/count', { count: r.count })] : []), ...badges.map((b) => b.text)].join(', ')}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown F2"
                tabIndex={r === current ? 0 : -1}
                title={title}
                className={['st-row', `st-${r.kind}`, isOn(r) && 'st-on', drop && `st-drop-${drop}`, drag?.moved && drag.row.key === r.key && 'st-dragged'].filter(Boolean).join(' ')}
                onPointerDown={(e) => down(r, e)}
                onClick={(e) => !dragged.current && !(e.target as Element).closest('button, input') && choose(r)}
                onDoubleClick={(e) => !(e.target as Element).closest('button, input') && r.id !== null && (here === 'chapters' && r.kind === 'scene' ? openInEditor(r.id) : setRenaming(r.key))}
                onContextMenu={() => setActive(r.key)}
                onFocus={(e) => e.target === e.currentTarget && setActive(r.key)}
                onKeyDown={(e) => keyDown(r, e)}
              >
                {r.kind === 'chapter' && (
                  <button type="button" className="st-fold" tabIndex={-1} aria-hidden="true" disabled={searching} onClick={() => toggle(r)}>
                    {r.open ? '▾' : '▸'}
                  </button>
                )}
                {renaming === r.key && r.kind === 'scene' ? (
                  <SceneNameInput store={store} scene={r.scene} run={run} onDone={doneRenaming(r.key)} />
                ) : renaming === r.key && r.id !== null ? (
                  <ChapterNameInput store={store} chapter={{ id: r.id, title }} run={run} onDone={doneRenaming(r.key)} />
                ) : (
                  <span className="st-name">{title}</span>
                )}
                {badges.map((b) => (
                  <span key={b.icon} className={b.icon === '⚠' ? 'st-mark st-warn' : 'st-mark'} title={b.text} aria-hidden="true">
                    {b.icon}
                  </span>
                ))}
                {r.kind === 'chapter' && (
                  <span className="st-count" aria-hidden="true">
                    {r.count}
                  </span>
                )}
                <button
                  type="button"
                  className="st-more"
                  tabIndex={r === current ? 0 : -1}
                  aria-haspopup="menu"
                  aria-label={t('studio/scenes/actions', { title })}
                  onClick={(e) => {
                    // o mesmo menu do botão direito, embaixo do botão
                    const box = e.currentTarget.getBoundingClientRect();
                    e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left, clientY: box.bottom }));
                  }}
                >
                  ⋯
                </button>
              </li>
            );
          })}
        </ul>
      </ContextMenu>
      <div className="st-foot">
        <button type="button" onClick={() => newScene(target === undefined ? (chapters[0]?.id ?? null) : target)}>
          <span aria-hidden="true">＋ </span>
          {t('studio/chapters/scene_new')}
        </button>
        <button type="button" onClick={newChapter}>
          <span aria-hidden="true">＋ </span>
          {t('studio/chapters/new_chapter')}
        </button>
      </div>
    </div>
  );
}
