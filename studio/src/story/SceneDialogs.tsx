import { deleteScene, moveScenes } from '../chapter-manager/commands';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { runCommand } from '../scene-editor/commands';
import { Dialog } from '../ui';
import { chapterIdOf, chapterTitle, conditionsCiting, linkedScenes, linksBrokenByMove, linksTo, sceneRoles, sceneTitle } from './links';

interface Common {
  store: DocumentStore;
  run: (fn: () => void) => void;
  close: () => void;
  sceneId: string;
}

/** "Mover junto", "deixar sem capítulo" ou "desfazer as ligações": a cena é chamada por outras do capítulo dela. */
export function MoveDialog({ store, run, close, sceneId, chapter }: Common & { chapter: string | null }) {
  const t = useT();
  const doc = store.getState().doc;
  if (!doc.scenes[sceneId]) return null;
  const broken = linksBrokenByMove(doc, new Set([sceneId]), chapter);
  const group = linkedScenes(doc, sceneId, chapter);
  const canBeGlobal = chapter !== null && chapterIdOf(doc, sceneId) !== null && linksBrokenByMove(doc, new Set([sceneId]), null).length === 0;
  const act = (sceneIds: string[], to: string | null, unlink = false): void => {
    close();
    run(() => runCommand(store, moveScenes, { sceneIds, chapter: to, unlink }));
  };
  return (
    <Dialog
      title={t('studio/story/move_title', { scene: sceneTitle(doc, sceneId) })}
      onClose={close}
      actions={
        <>
          <button type="button" onClick={() => act(group, chapter)}>{t('studio/story/move_together', { count: group.length })}</button>
          {canBeGlobal && <button type="button" onClick={() => act([sceneId], null)}>{t('studio/story/move_global')}</button>}
          <button type="button" onClick={() => act([sceneId], chapter, true)}>{t('studio/story/move_unlink')}</button>
          <button type="button" onClick={close}>{t('studio/story/cancel')}</button>
        </>
      }
    >
      <p>{t('studio/story/move_text')}</p>
      <ul>
        {broken.map((l) => (
          <li key={`${l.from}/${l.nodeId}`}>{t('studio/story/link', { from: sceneTitle(doc, l.from), to: sceneTitle(doc, l.to) })}</li>
        ))}
      </ul>
      <p>{t('studio/story/move_group', { scenes: group.map((id) => sceneTitle(doc, id)).join(', ') })}</p>
    </Dialog>
  );
}

/** O que muda ao apagar a cena, antes de apagar. */
export function DeleteDialog({ store, run, close, sceneId }: Common) {
  const t = useT();
  const doc = store.getState().doc;
  if (!doc.scenes[sceneId]) return null;
  const from = [...new Set(linksTo(doc, sceneId).map((l) => sceneTitle(doc, l.from)))];
  const roles = sceneRoles(doc, sceneId);
  const citing = conditionsCiting(doc, sceneId).map((c) => (c.kind === 'scene' ? sceneTitle(doc, c.id) : chapterTitle(doc, c.id)));
  return (
    <Dialog
      title={t('studio/story/delete_title', { scene: sceneTitle(doc, sceneId) })}
      onClose={close}
      actions={
        <>
          <button type="button" className="ui-danger" onClick={() => { close(); run(() => runCommand(store, deleteScene, { sceneId, unlink: true })); }}>{t('studio/chapters/scene_delete')}</button>
          <button type="button" onClick={close}>{t('studio/story/cancel')}</button>
        </>
      }
    >
      <p>{t('studio/story/delete_undo')}</p>
      {from.length > 0 && <p>{t('studio/story/delete_links', { scenes: from.join(', ') })}</p>}
      {roles.map((r) => (
        <p key={`${r.chapterId}/${r.role}`}>{t(`studio/story/delete_${r.role}`, { chapter: chapterTitle(doc, r.chapterId) })}</p>
      ))}
      {citing.length > 0 && <p>{t('studio/story/delete_conditions', { places: citing.join(', ') })}</p>}
    </Dialog>
  );
}
