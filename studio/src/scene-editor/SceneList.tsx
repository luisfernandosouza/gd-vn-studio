import { useMemo, useState } from 'react';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { SceneNameInput } from '../story/SceneNameInput';
import type { ChapterEntry, SceneEntry } from '../story/structure';
import { useSceneMenu } from '../story/use-scene-menu';
import { ContextMenu, Menu } from '../ui';

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Coluna de cenas do editor (F3.11, #303): agrupada por capítulo (cenas globais à parte), com busca e as ações
 * Renomear, Duplicar, Mover de capítulo e Apagar — no botão "⋯" de cada cena e no menu de contexto. Mover e Apagar
 * perguntam antes quando outras cenas são afetadas (`useSceneMenu`, o mesmo de Capítulos e cenas); cada ação é um passo de desfazer.
 */
export function SceneList({ store, scenes, chapters, current, onChoose, run }: { store: DocumentStore; scenes: SceneEntry[]; chapters: ChapterEntry[]; current: string | undefined; onChoose: (id: string) => void; run: (fn: () => void) => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const { itemsFor, dialog } = useSceneMenu({ store, chapters, here: 'editor', run, onRename: setRenaming, onDuplicated: onChoose });

  const groups = useMemo(() => {
    const q = fold(query.trim());
    const match = (s: SceneEntry): boolean => !q || fold(s.title).includes(q);
    const list = chapters.map((c) => ({ key: c.id, title: c.title, scenes: scenes.filter((s) => s.chapter === c.id && match(s)) }));
    list.push({ key: '', title: t('studio/scenes/global'), scenes: scenes.filter((s) => (s.chapter === null || !chapters.some((c) => c.id === s.chapter)) && match(s)) });
    return list.filter((g) => g.scenes.length > 0);
  }, [query, scenes, chapters, t]);

  return (
    <div className="se-scene-list">
      {dialog}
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
                    <SceneNameInput store={store} scene={s} run={run} onDone={() => setRenaming(null)} />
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
