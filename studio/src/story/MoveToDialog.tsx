import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { Dialog } from '../ui';
import type { ChapterEntry, SceneEntry } from './structure';

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "Mover para…": escolhe o capítulo por nome, com busca. Um item de menu por capítulo não cabe em projeto grande. */
export function MoveToDialog({ scene, chapters, onMove, onClose }: { scene: SceneEntry; chapters: ChapterEntry[]; onMove: (chapter: string | null) => void; onClose: () => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const options = useMemo(() => {
    const all: { id: string | null; title: string }[] = [...chapters.filter((c) => c.id !== scene.chapter), ...(scene.chapter !== null ? [{ id: null, title: t('studio/scenes/move_global') }] : [])];
    return all.filter((c) => fold(c.title).includes(fold(query.trim())));
  }, [chapters, scene.chapter, query, t]);
  const pick = (id: string | null): void => {
    onClose();
    onMove(id);
  };
  return (
    <Dialog title={t('studio/tree/move_title', { scene: scene.title })} onClose={onClose} actions={<button type="button" onClick={onClose}>{t('studio/story/cancel')}</button>}>
      <input
        type="search"
        autoFocus
        aria-label={t('studio/tree/move_search')}
        placeholder={t('studio/tree/move_search')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && options[0] && query.trim() !== '' && pick(options[0].id)}
      />
      <ul className="st-move-list">
        {options.map((c) => (
          <li key={c.id ?? ''}>
            <button type="button" onClick={() => pick(c.id)}>
              {c.title}
            </button>
          </li>
        ))}
        {options.length === 0 && <li>{t('studio/tree/none')}</li>}
      </ul>
    </Dialog>
  );
}
