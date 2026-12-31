import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { createScene, runCommand as runSceneCommand } from '../scene-editor/commands';
import { friendlyError, type FriendlyError } from '../scene-editor/friendly-error';
import { EditorProvider, type EditorContext } from '../scene-editor/context';
import { ConditionsEditor } from '../scene-editor/LogicEditor';
import { buildCatalog, entitySysVars } from '../scene-editor/logic';
import type { Json } from '../scene-editor/nodes';
import { ErrorNotice } from '../story/ErrorNotice';
import { ChapterSummary } from '../story/ChapterSummary';
import { SceneNameInput, TitleInput } from '../story/NameInput';
import { rememberSelection, storySelection } from '../story/selection';
import { orderedChapters, orderedScenes, type SceneEntry } from '../story/structure';
import { StoryTree } from '../story/StoryTree';
import { openInEditor, useSceneMenu } from '../story/use-scene-menu';
import { ContextMenu, Menu } from '../ui';
import {
  addChapterGroup,
  groupIdFor,
  applyPreset,
  chaptersPointingTo,
  deleteChapter,
  removeChapterGroup,
  scenesOfChapter,
  setChapterField,
  setOnExhausted,
  setSceneGroup,
  setSchedulingField,
} from './commands';
import { detectPreset, PRESET_IDS, priorityLevel, resolveScheduling, type Scheduling } from './model';
import './chapter-manager.css';
import { lab } from '../document/label';

const GLOBAL = '__global__';
type Entity = { id: string; title: string };
const list = (o: Record<string, Json>): Json[] => Object.values(o);
const titleOf = (e: Json): string => String(e.title ?? e.id);

/** Gerenciador de capítulos e cenas (M6-04): metadados de agendamento sem ver JSON (Req §3.2, Data Model §7 e §8.1). */
export function ChapterManager({ store, initialChapterId, initialSceneId }: { store: DocumentStore; initialChapterId?: string; /** Abre o agendamento desta cena ("Ir até lá"). */ initialSceneId?: string }) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const chapters = useMemo(() => orderedChapters(doc), [doc]);
  const scenes = useMemo(() => orderedScenes(doc), [doc]);
  const [chosen, setChosen] = useState<string | undefined>(() => {
    if (initialSceneId && doc.scenes[initialSceneId]) return ((doc.scenes[initialSceneId] as Json).chapter as string | null) ?? GLOBAL;
    if (initialChapterId) return initialChapterId;
    const { chapterId } = storySelection(store);
    return chapterId === null ? GLOBAL : chapterId;
  });
  const [openScene, setOpenScene] = useState<string | null>(initialSceneId ?? null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Cena em que o autor está nas duas abas; aqui só fica marcada. */
  const [here, setHere] = useState<string | undefined>(() => initialSceneId ?? (initialChapterId ? undefined : storySelection(store).sceneId));
  const [error, setError] = useState<FriendlyError | null>(null);
  // quem veio de "Ir até lá" para o capítulo veio por causa das regras dele
  const [rulesOpen, setRulesOpen] = useState(() => (initialChapterId !== undefined && !initialSceneId) || storySelection(store).rulesOpen === true);
  const showRules = (open: boolean): void => {
    setRulesOpen(open);
    rememberSelection(store, { rulesOpen: open });
  };
  const current = chosen === GLOBAL ? GLOBAL : chosen && doc.chapters[chosen] ? chosen : chapters[0]?.id;
  const chapter = current && current !== GLOBAL ? (doc.chapters[current] as Json | undefined) : undefined;
  const chapterScenes = scenes.filter((s) => s.chapter === (current === GLOBAL ? null : (current ?? null)));
  useEffect(() => {
    if (current) rememberSelection(store, { chapterId: current === GLOBAL ? null : current });
  }, [store, current]);
  const pickScene = (id: string): void => {
    setHere(id);
    rememberSelection(store, { sceneId: id, nodeId: storySelection(store).sceneId === id ? storySelection(store).nodeId : null });
  };
  // entry/fallback só podem apontar para cena do capítulo ou global (R014)
  const eligible = scenes.filter((s) => s.chapter === null || s.chapter === current);

  const safe = (fn: () => void): void => {
    setError(null);
    try {
      fn();
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const menu = useSceneMenu({ store, chapters, here: 'chapters', run: safe, onRename: setRenaming, onDuplicated: pickScene });
  // quem chega vê a cena em que estava, mesmo no fim da lista
  useEffect(() => {
    document.querySelector('.cm-scenes [aria-current="true"]')?.scrollIntoView?.({ block: initialSceneId ? 'center' : 'nearest' });
  }, [initialSceneId]);
  const set = (path: string, value: unknown, coalesce = false): void =>
    safe(() => current && runSceneCommand(store, setChapterField, { chapterId: current, path, value }, coalesce ? `${current}${path}` : undefined));

  const newScene = (): void =>
    safe(() => {
      const id = uuidv7();
      runSceneCommand(store, createScene, { id, chapter: current === GLOBAL ? null : (current ?? null), title: t('studio/scene/default_title'), firstNodeId: uuidv7() });
      setOpenScene(id);
      pickScene(id);
    });

  const completion = (chapter?.completion ?? {}) as Json;
  const onExhausted = String(completion.on_exhausted ?? 'advance');
  const groups = ((chapter?.exclusive_groups ?? []) as { id: string; description?: string }[]);
  const next = ((chapter?.next ?? []) as { chapter: string; priority?: number; conditions?: Json[] }[]);

  return (
    <section
      className="chapter-manager"
      aria-label={t('studio/chapters/title')}
    >
      <aside className="cm-chapters">
        <StoryTree
          store={store}
          here="chapters"
          sceneId={here}
          chapterId={current === GLOBAL ? null : current}
          onScene={(id) => {
            setChosen(((store.getState().doc.scenes[id] as Json).chapter as string | null) ?? GLOBAL);
            setOpenScene(id);
            pickScene(id);
          }}
          onChapter={(id) => {
            setChosen(id ?? GLOBAL);
            setOpenScene(null);
            setHere(undefined);
          }}
          run={safe}
        />
      </aside>
      <div className="cm-main">
        {error && <ErrorNotice error={error} onClose={() => setError(null)} className="cm-error" />}
        {menu.dialog}
        <header className="cm-head">
          {chapter && current ? (
            <label className="cm-field">
              {t('studio/chapters/f_title')}
              <TitleInput key={current} value={String(chapter.title ?? '')} onWrite={(v) => set('/title', v, true)} />
            </label>
          ) : (
            <h2>{t('studio/chapters/global')}</h2>
          )}
          <p className="cm-summary">{chapter && current ? <ChapterSummary doc={doc} chapterId={current} /> : t('studio/chapters/global_help')}</p>
        </header>
        <h3>{t('studio/chapters/scenes')}</h3>
        {chapterScenes.length === 0 && <p className="cm-note">{t('studio/chapters/no_scenes')}</p>}
        <ul className="cm-scenes">
          {chapterScenes.map((s) => (
            <SceneRow
              key={s.id}
              entry={s}
              scene={doc.scenes[s.id] as Json}
              here={here === s.id}
              open={openScene === s.id}
              toggle={() => {
                setOpenScene(openScene === s.id ? null : s.id);
                pickScene(s.id);
              }}
              renaming={renaming === s.id}
              doneRenaming={() => setRenaming(null)}
              chapters={chapters}
              groups={groups}
              safe={safe}
              menu={menu}
              store={store}
            />
          ))}
        </ul>
        <button type="button" onClick={newScene}>{t('studio/chapters/scene_new')}</button>
        {chapter && current && (
          <details className="cm-chapter" open={rulesOpen} onToggle={(e) => showRules(e.currentTarget.open)}>
            <summary>{t('studio/chapters/rules')}</summary>
            <label className="cm-field">
              {t('studio/chapters/entry')}
              <select value={String(chapter.entry_scene ?? '')} onChange={(e) => set('/entry_scene', e.target.value || undefined)}>
                <option value="">{t('studio/chapters/none')}</option>
                {eligible.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            </label>
            <label className="cm-field">
              {t('studio/chapters/exhausted')}
              <select
                value={onExhausted}
                onChange={(e) => safe(() => runSceneCommand(store, setOnExhausted, { chapterId: current, value: e.target.value as 'advance', fallbackScene: eligible[0]?.id }))}
              >
                {(['advance', 'scene', 'end_game'] as const).map((v) => (
                  <option key={v} value={v}>{t(`studio/chapters/exhausted_${v}`)}</option>
                ))}
              </select>
            </label>
            {onExhausted === 'scene' && (
              <label className="cm-field">
                {t('studio/chapters/fallback')}
                <select value={String(completion.fallback_scene ?? '')} onChange={(e) => set('/completion/fallback_scene', e.target.value)}>
                  {eligible.map((s) => (
                    <option key={s.id} value={s.id}>{s.title}</option>
                  ))}
                </select>
              </label>
            )}
            <LogicScope store={store} chapterId={current}>
              <fieldset className="cm-logic">
                <legend>{t('studio/chapters/completion_conditions')}</legend>
                <ConditionsEditor emptyText={t('studio/logic/empty_completion')} value={completion.conditions} onChange={(v, typing) => set('/completion/conditions', emptyToUndefined(v), typing)} />
              </fieldset>
            </LogicScope>

            <h3>{t('studio/chapters/next')}</h3>
            <ul className="cm-next">
              {next.map((n, i) => (
                <li key={`${n.chapter}-${i}`}>
                  <select aria-label={t('studio/chapters/chapter')} value={n.chapter} onChange={(e) => set(`/next/${i}/chapter`, e.target.value)}>
                    {chapters.map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                  <label>
                    {t('studio/chapters/priority')}
                    <input type="number" min={0} max={1000} value={n.priority ?? 100} onChange={(e) => set(`/next/${i}/priority`, clampInt(e.target.value, 0, 1000, 100), true)} />
                  </label>
                  <small>{levelText(t, n.priority ?? 100)}</small>
                  <LogicScope store={store} chapterId={current}>
                    <ConditionsEditor emptyText={t('studio/logic/empty_next')} value={n.conditions} onChange={(v, typing) => set(`/next/${i}/conditions`, emptyToUndefined(v), typing)} />
                  </LogicScope>
                  <button type="button" onClick={() => safe(() => store.applyEdit([{ op: 'remove', path: `/chapters/${current}/next/${i}` }], { label: lab('chapter_remove_next'), autoTest: true }))}>
                    {t('studio/chapters/remove')}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={chapters.length === 0}
              onClick={() =>
                safe(() => {
                  const target = (chapters.find((c) => c.id !== current) ?? chapters[0])?.id;
                  if (!target) return;
                  store.applyEdit(
                    chapter.next === undefined ? [{ op: 'add', path: `/chapters/${current}/next`, value: [{ chapter: target, priority: 100 }] }] : [{ op: 'add', path: `/chapters/${current}/next/-`, value: { chapter: target, priority: 100 } }],
                    { label: lab('chapter_add_next'), autoTest: true },
                  );
                })
              }
            >
              {t('studio/chapters/next_add')}
            </button>

            <h3>{t('studio/chapters/groups')}</h3>
            <GroupList
              groups={groups}
              members={(id) => chapterScenes.filter((s) => ((doc.scenes[s.id] as Json).scheduling as Scheduling | undefined)?.exclusive_groups?.includes(id))}
              onAdd={(name) => safe(() => runSceneCommand(store, addChapterGroup, { chapterId: current, id: groupIdFor(doc, current, name), description: name }))}
              onRemove={(id) => safe(() => runSceneCommand(store, removeChapterGroup, { chapterId: current, id }))}
            />
          </details>
        )}
        {chapter && current && (
          <DeleteChapter
            key={current}
            title={titleOf(chapter)}
            sceneCount={scenesOfChapter(doc, current).length}
            pointedBy={chaptersPointingTo(doc, current).length}
            last={chapters.length <= 1}
            onDelete={(mode) => safe(() => runSceneCommand(store, deleteChapter, { chapterId: current, scenes: mode }))}
          />
        )}

      </div>
    </section>
  );
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && raw.trim() !== '' ? Math.min(max, Math.max(min, n)) : fallback;
}

type T = ReturnType<typeof useT>;
const levelText = (t: T, priority: number): string => {
  const l = priorityLevel(priority);
  const level = t(`studio/chapters/level_${l.key}`);
  return l.exact ? t('studio/chapters/level_exact', { level }) : t('studio/chapters/level_near', { level, value: priority });
};

function GroupList({ groups, members, onAdd, onRemove }: { groups: { id: string; description?: string }[]; members: (id: string) => Entity[]; onAdd: (id: string) => void; onRemove: (id: string) => void }) {
  const t = useT();
  const [name, setName] = useState('');
  return (
    <>
      <ul className="cm-groups">
        {groups.map((g) => (
          <li key={g.id} data-group={g.id}>
            <strong title={g.id}>{g.description || g.id}</strong> <span>({members(g.id).map((s) => s.title).join(', ') || t('studio/chapters/group_empty')})</span> 
            <button type="button" onClick={() => onRemove(g.id)}>{t('studio/chapters/remove')}</button>
          </li>
        ))}
      </ul>
      <label className="cm-field">
        {t('studio/chapters/group_name')}
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="button" disabled={!name.trim()} onClick={() => { onAdd(name.trim()); setName(''); }}>
        {t('studio/chapters/group_add')}
      </button>
    </>
  );
}

function SceneRow({ entry, scene, here, open, toggle, renaming, doneRenaming, chapters, groups, safe, store, menu }: { entry: SceneEntry; scene: Json; here: boolean; open: boolean; toggle: () => void; renaming: boolean; doneRenaming: () => void; chapters: Entity[]; groups: { id: string; description?: string }[]; safe: (fn: () => void) => void; store: DocumentStore; menu: ReturnType<typeof useSceneMenu> }) {
  const t = useT();
  const id = String(scene.id);
  const sched = scene.scheduling as Scheduling | undefined;
  const r = resolveScheduling(sched);
  const preset = detectPreset(sched);
  // já aberto quando nenhuma predefinição descreve a cena; depois disso, só o autor abre e fecha
  const [numbersOpen] = useState(preset === null);
  const run = <A,>(cmd: Parameters<typeof runSceneCommand<A>>[1], args: A, coalesce?: string): void => safe(() => runSceneCommand(store, cmd, args, coalesce));
  const field = (f: keyof Scheduling, value: unknown, coalesce = false): void => run(setSchedulingField, { sceneId: id, field: f, value }, coalesce ? `${id}/${f}` : undefined);
  const inGroup = new Set(sched?.exclusive_groups ?? []);
  return (
    <li data-scene={id} className={open ? 'open' : undefined}>
      <ContextMenu label={t('studio/scenes/actions', { title: entry.title })} items={menu.itemsFor(entry)} className="cm-row">
        {renaming ? (
          <SceneNameInput store={store} scene={entry} run={safe} onDone={doneRenaming} />
        ) : (
          <button type="button" className="cm-title" aria-expanded={open} aria-current={here || undefined} onClick={toggle} onDoubleClick={() => openInEditor(id)}>{entry.title}</button>
        )}
        <button type="button" className="cm-open" aria-label={t('studio/scenes/open_named', { title: entry.title })} onClick={() => openInEditor(id)}>{t('studio/scenes/open_editor')}</button>
        <label>
          {t('studio/chapters/schedule')}
          <select
            value={preset ?? 'custom'}
            onChange={(e) => e.target.value !== 'custom' && run(applyPreset, { sceneId: id, preset: e.target.value as (typeof PRESET_IDS)[number] })}
          >
            {preset === null && <option value="custom">{t('studio/chapters/preset_custom')}</option>}
            {PRESET_IDS.map((p) => (
              <option key={p} value={p}>{t(`studio/chapters/preset_${p}`)}</option>
            ))}
          </select>
        </label>
        {r.mode === 'scheduled' && <small>{levelText(t, r.priority)}</small>}
        <Menu label="⋯" ariaLabel={t('studio/scenes/actions', { title: entry.title })} items={menu.itemsFor(entry)} align="end" />
      </ContextMenu>
      {open && (
        <div className="cm-advanced">
          <LogicScope store={store} sceneId={id} withoutSceneVars>
            <fieldset className="cm-logic">
              <legend>{t('studio/chapters/conditions')}</legend>
              <ConditionsEditor emptyText={t('studio/logic/empty_schedule')} value={sched?.conditions} onChange={(v, typing) => field('conditions', emptyToUndefined(v), typing)} />
            </fieldset>
          </LogicScope>
          {groups.length > 0 && (
            <fieldset>
              <legend>{t('studio/chapters/groups')}</legend>
              {groups.map((g) => (
                <label key={g.id}>
                  <input type="checkbox" checked={inGroup.has(g.id)} onChange={(e) => run(setSceneGroup, { sceneId: id, group: g.id, member: e.target.checked })} />
                  {g.description || g.id}
                </label>
              ))}
            </fieldset>
          )}
          <label className="cm-field">
            {t('studio/chapters/chapter')}
            <select value={String(scene.chapter ?? GLOBAL)} onChange={(e) => menu.move(id, e.target.value === GLOBAL ? null : e.target.value)}>
              <option value={GLOBAL}>{t('studio/chapters/global')}</option>
              {chapters.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </label>
          <details className="cm-numbers" open={numbersOpen}>
          <summary>{t('studio/chapters/advanced')}</summary>
          <label className="cm-field">
            {t('studio/chapters/mode')}
            <select value={r.mode} onChange={(e) => field('mode', e.target.value === 'scheduled' ? undefined : e.target.value)}>
              <option value="scheduled">{t('studio/chapters/mode_scheduled')}</option>
              <option value="manual">{t('studio/chapters/mode_manual')}</option>
            </select>
          </label>
          <label className="cm-field">
            {t('studio/chapters/priority')}
            <input type="number" min={0} max={1000} value={r.priority} onChange={(e) => field('priority', clampInt(e.target.value, 0, 1000, 100), true)} />
          </label>
          <label className="cm-field">
            {t('studio/chapters/max_plays')}
            <input
              type="number"
              min={1}
              disabled={r.max_plays === null}
              value={r.max_plays ?? ''}
              onChange={(e) => field('max_plays', clampInt(e.target.value, 1, 1e6, 1), true)}
            />
          </label>
          <label>
            <input type="checkbox" checked={r.max_plays === null} onChange={(e) => field('max_plays', e.target.checked ? null : 1)} />
            {t('studio/chapters/unlimited')}
          </label>
          <label className="cm-field">
            {t('studio/chapters/cooldown')}
            <input type="number" min={0} value={r.cooldown} onChange={(e) => field('cooldown', clampInt(e.target.value, 0, 1e6, 0), true)} />
          </label>
          <label className="cm-field">
            {t('studio/chapters/weight')}
            <input
              type="number"
              min={0}
              step="any"
              value={sched?.weight ?? 1}
              onChange={(e) => field('weight', Number(e.target.value) > 0 ? Number(e.target.value) : undefined, true)}
            />
          </label>
          <label className="cm-field">
            {t('studio/chapters/order')}
            <input type="number" value={sched?.order ?? ''} onChange={(e) => field('order', e.target.value === '' ? undefined : clampInt(e.target.value, -1e9, 1e9, 0), true)} />
          </label>
          </details>
        </div>
      )}
    </li>
  );
}

const emptyToUndefined = (v: unknown): unknown => (Array.isArray(v) && v.length === 0 ? undefined : v);

/**
 * Contexto do Condition Editor (M6-06) fora do editor de cenas. As condições de agendamento não podem usar
 * `scene.*` (Data Model §8.1); as de capítulo usam as variáveis `chapter.*` do próprio capítulo (§7).
 */
function LogicScope({ store, sceneId, chapterId, withoutSceneVars, children }: { store: DocumentStore; sceneId?: string; chapterId?: string; withoutSceneVars?: boolean; children: ReactNode }) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const ctx = useMemo<EditorContext>(() => {
    const anchor = sceneId ?? '__chapter__';
    const base = chapterId ? { ...doc, scenes: { ...doc.scenes, [anchor]: { id: anchor, chapter: chapterId } } } : doc;
    const variables = [
      ...buildCatalog(base, anchor, (id) => id.replace(/^sys\./, '')),
      ...entitySysVars(doc, {
        scenePlays: (title) => t('studio/logic/sys/scene_plays', { title }),
        chapterDone: (title) => t('studio/logic/sys/chapter_done', { title }),
        ending: (name) => t('studio/logic/sys/ending', { name }),
      }),
    ].filter((v) => !(withoutSceneVars || chapterId) || v.group !== 'scene');
    return {
      store,
      sceneId: sceneId ?? '',
      nodeIds: [],
      nodeLabels: {},
      characters: list(doc.characters).map((c) => ({ id: String(c.id), name: String(c.name ?? c.id) })),
      assets: [],
      sets: [],
      scenes: orderedScenes(doc),
      chapters: orderedChapters(doc),
      variables,
    };
  }, [doc, store, sceneId, chapterId, withoutSceneVars, t]);
  return <EditorProvider value={ctx}>{children}</EditorProvider>;
}

/** "Apagar capítulo…" (F4.2, #308): pede confirmação e a escolha sobre as cenas do capítulo. */
function DeleteChapter({ title, sceneCount, pointedBy, last, onDelete }: { title: string; sceneCount: number; pointedBy: number; last: boolean; onDelete: (mode: 'delete' | 'global') => void }) {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const [mode, setMode] = useState<'delete' | 'global'>('global');
  if (!confirming) {
    return (
      <button type="button" className="cm-delete-chapter" disabled={last} title={last ? t('studio/chapters/delete_last') : undefined} onClick={() => setConfirming(true)}>
        {t('studio/chapters/delete_chapter')}
      </button>
    );
  }
  return (
    <div role="group" aria-label={t('studio/chapters/delete_confirm')} className="cm-confirm">
      <p role="alert">
        {t('studio/chapters/delete_text', { title })}
        {pointedBy > 0 && ` ${t('studio/chapters/delete_pointed', { count: pointedBy })}`}
      </p>
      {sceneCount > 0 && (
        <div role="radiogroup" aria-label={t('studio/chapters/delete_scenes', { count: sceneCount })}>
          <label>
            <input type="radio" name="cm-del-mode" checked={mode === 'global'} onChange={() => setMode('global')} /> {t('studio/chapters/delete_keep', { count: sceneCount })}
          </label>
          <label>
            <input type="radio" name="cm-del-mode" checked={mode === 'delete'} onChange={() => setMode('delete')} /> {t('studio/chapters/delete_with', { count: sceneCount })}
          </label>
        </div>
      )}
      <button type="button" onClick={() => onDelete(sceneCount > 0 ? mode : 'delete')}>{t('studio/chapters/delete_yes')}</button>
      <button type="button" onClick={() => setConfirming(false)}>{t('studio/chapters/delete_cancel')}</button>
    </div>
  );
}
