import { useState } from 'react';
import { duplicateScene } from '../chapter-manager/commands';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { uuidv7 } from '../project-manager/ids';
import { runCommand } from '../scene-editor/commands';
import type { MenuItem } from '../ui';
import { MoveToDialog } from './MoveToDialog';
import type { ChapterEntry, SceneEntry } from './structure';
import { useSceneActions, type SceneActions } from './use-scene-actions';

export const openInEditor = (sceneId: string): void => useReveal.getState().reveal({ kind: 'scene', sceneId });
export const showInChapter = (sceneId: string): void => useReveal.getState().reveal({ kind: 'scene', sceneId, part: 'scheduling' });

/** O menu de uma cena, com as mesmas ações no Editor de cenas e em Capítulos e cenas. */
export function useSceneMenu({ store, chapters, here, run, onRename, onDuplicated }: { store: DocumentStore; chapters: ChapterEntry[]; here: 'editor' | 'chapters'; run: (fn: () => void) => void; onRename: (id: string) => void; onDuplicated: (id: string) => void }): SceneActions & { itemsFor: (scene: SceneEntry, order?: MenuItem[]) => MenuItem[] } {
  const t = useT();
  const actions = useSceneActions(store, run);
  const [moving, setMoving] = useState<SceneEntry | null>(null);
  /** `order` são os itens de subir e descer, que só a árvore tem. */
  const itemsFor = (scene: SceneEntry, order: MenuItem[] = []): MenuItem[] => [
    here === 'editor'
      ? { id: 'in-chapter', label: t('studio/scenes/in_chapter'), onSelect: () => showInChapter(scene.id) }
      : { id: 'open', label: t('studio/scenes/open_editor'), onSelect: () => openInEditor(scene.id) },
    { id: 'rename', label: t('studio/scenes/rename'), separatorBefore: true, onSelect: () => onRename(scene.id) },
    {
      id: 'duplicate',
      label: t('studio/scenes/duplicate'),
      onSelect: () =>
        run(() => {
          const newId = uuidv7();
          runCommand(store, duplicateScene, { sceneId: scene.id, newId, title: t('studio/scenes/copy_title', { title: scene.title }), makeId: uuidv7 });
          onDuplicated(newId);
        }),
    },
    ...order,
    { id: 'move', label: t('studio/tree/move'), separatorBefore: order.length === 0, disabled: chapters.length === 0, onSelect: () => setMoving(scene) },
    { id: 'delete', label: t('studio/scenes/delete'), danger: true, separatorBefore: true, onSelect: () => actions.remove(scene.id) },
  ];
  return {
    ...actions,
    itemsFor,
    dialog: (
      <>
        {actions.dialog}
        {moving && <MoveToDialog scene={moving} chapters={chapters} onClose={() => setMoving(null)} onMove={(chapter) => actions.move(moving.id, chapter)} />}
      </>
    ),
  };
}
