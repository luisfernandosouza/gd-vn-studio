import { useMemo, useState } from 'react';
import { deleteScene, duplicateScene, moveScene } from '../chapter-manager/commands';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { ContextMenu, Menu, type MenuItem } from '../ui';
import { runCommand, setSceneField } from './commands';
import type { DocumentStore } from '../document';

export interface SceneEntry {
  id: string;
  title: string;
  chapter: string | null;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Coluna de cenas do editor (F3.11, #303): agrupada por capítulo (cenas globais à parte), com busca e as ações
 * Renomear, Duplicar, Mover de capítulo e Apagar — no botão "⋯" de cada cena e no menu de contexto. Cada ação é um
 * passo de desfazer, então Apagar não pede confirmação: Ctrl+Z traz a cena de volta.
 */
export function SceneList({ store, scenes, chapters, current, onChoose, run }: { store: DocumentStore; scenes: SceneEntry[]; chapters: { id: string; title: string }[]; current: string | undefined; onChoose: (id: string) => void; run: (fn: () => void) => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);

  const groups = useMemo(() => {
    const q = fold(query.trim());
    const match = (s: SceneEntry): boolean => !q || fold(s.title).includes(q);
    const list = chapters.map((c) => ({ key: c.id, title: c.title, scenes: scenes.filter((s) => s.chapter === c.id && match(s)) }));
    list.push({ key: '', title: t('studio/scenes/global'), scenes: scenes.filter((s) => (s.chapter === null || !chapters.some((c) => c.id === s.chapter)) && match(s)) });
    return list.filter((g) => g.scenes.length > 0);
  }, [query, scenes, chapters, t]);

  const itemsFor = (scene: SceneEntry): MenuItem[] => [
    { id: 'rename', label: t('studio/scenes/rename'), onSelect: () => setRenaming(scene.id) },
    {
      id: 'duplicate',
      label: t('studio/scenes/duplicate'),
      onSelect: () =>
        run(() => {
          const newId = uuidv7();
          runCommand(store, duplicateScene, { sceneId: scene.id, newId, title: t('studio/scenes/copy_title', { title: scene.title }), makeId: uuidv7 });
          onChoose(newId);
        }),
    },
    ...chapters.filter((c) => c.id !== scene.chapter).map((c, i) => ({ id: `to-${c.id}`, label: t('studio/scenes/move_to', { chapter: c.title }), separatorBefore: i === 0, onSelect: () => run(() => runCommand(store, moveScene, { sceneId: scene.id, chapter: c.id })) })),
    ...(scene.chapter !== null ? [{ id: 'to-global', label: t('studio/scenes/move_global'), onSelect: () => run(() => runCommand(store, moveScene, { sceneId: scene.id, chapter: null })) }] : []),
    { id: 'delete', label: t('studio/scenes/delete'), danger: true, separatorBefore: true, onSelect: () => run(() => runCommand(store, deleteScene, { sceneId: scene.id })) },
  ];

  const commitRename = (scene: SceneEntry, value: string): void => {
    setRenaming(null);
    const title = value.trim();
    if (title && title !== scene.title) run(() => runCommand(store, setSceneField, { sceneId: scene.id, path: '/title', value: title }));
  };

  return (
    <div className="se-scene-list">
      <input type="search" aria-label={t('studio/scenes/search')} placeholder={t('studio/scenes/search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {groups.length === 0 && <p className="se-scene-none">{t('studio/scenes/none')}</p>}
      {groups.map((g) => (
        <section key={g.key || 'global'} aria-label={g.title}>
          <h3>{g.title}</h3>
          <ul>
            {g.scenes.map((s) => (
              <li key={s.id} data-scene={s.id}>
                <ContextMenu label={t('studio/scenes/actions', { title: s.title })} items={itemsFor(s)}>
                  {renaming === s.id ? (
                    <input
                      autoFocus
                      aria-label={t('studio/scenes/rename_label')}
                      defaultValue={s.title}
                      onBlur={(e) => commitRename(s, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(s, e.currentTarget.value);
                        else if (e.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <span className="se-scene-row">
                      <button type="button" aria-current={s.id === current} onClick={() => onChoose(s.id)}>
                        {s.title}
                      </button>
                      <Menu label="⋯" ariaLabel={t('studio/scenes/actions', { title: s.title })} items={itemsFor(s)} />
                    </span>
                  )}
                </ContextMenu>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
