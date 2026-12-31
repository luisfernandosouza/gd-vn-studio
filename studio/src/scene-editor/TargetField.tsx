import { getValue } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { requestableScenes } from '../story/structure';
import { openInEditor } from '../story/use-scene-menu';
import { runCommand } from './commands';
import type { EditorContext } from './context';
import type { SceneNode } from './nodes';
import { createTargetScene, sceneOfEnd, setTargetNode, setTargetScene } from './scene-target';

const NEW = '__new__';
const SCENE = 'scene:';

/** Para onde a opção leva: um passo desta cena, outra cena ou uma cena criada na hora. */
export function TargetField({ ctx, node, path, label, required, suggestedTitle }: { ctx: Pick<EditorContext, 'store' | 'sceneId' | 'nodeIds' | 'nodeLabels' | 'scenes'>; node: SceneNode; path: string; label: string; required: boolean; suggestedTitle: string }) {
  const t = useT();
  const { store, sceneId } = ctx;
  const doc = store.getState().doc;
  const nodes = (doc.scenes[sceneId]?.nodes ?? []) as SceneNode[];
  const goto = getValue(node, path);
  const goal = sceneOfEnd(nodes.find((n) => n.id === goto));
  const chapter = ctx.scenes.find((s) => s.id === sceneId)?.chapter ?? null;
  const allowed = requestableScenes(ctx.scenes, chapter).filter((s) => s.id !== sceneId || s.id === goal);
  const known = goal === null || allowed.some((s) => s.id === goal);
  const at = { sceneId, nodeId: node.id, path };
  const choose = (value: string): void => {
    const ids = { endId: uuidv7(), guardId: uuidv7() };
    if (value === NEW) runCommand(store, createTargetScene, { ...at, ...ids, target: uuidv7(), firstNodeId: uuidv7(), title: suggestedTitle.trim() || t('studio/scene/default_title') });
    else if (value.startsWith(SCENE)) runCommand(store, setTargetScene, { ...at, ...ids, target: value.slice(SCENE.length) });
    else runCommand(store, setTargetNode, { ...at, value: value || undefined });
  };
  return (
    <>
      <select aria-label={label} value={goal !== null ? SCENE + goal : typeof goto === 'string' ? goto : ''} onChange={(e) => choose(e.target.value)}>
        {(!required || goto === undefined || goto === '') && <option value="">—</option>}
        <optgroup label={t('studio/scene/target/scenes')}>
          {allowed.map((s) => (
            <option key={s.id} value={SCENE + s.id}>
              {t('studio/scene/target/scene', { scene: s.title })}
            </option>
          ))}
          {!known && <option value={SCENE + String(goal)}>{t('studio/scene/then/other_chapter', { scene: ctx.scenes.find((s) => s.id === goal)?.title ?? String(goal) })}</option>}
          <option value={NEW}>{t('studio/scene/target/new')}</option>
        </optgroup>
        <optgroup label={t('studio/scene/target/steps')}>
          {ctx.nodeIds
            .filter((id) => id !== node.id && !(goal !== null && id === goto))
            .map((id) => (
              <option key={id} value={id}>
                {ctx.nodeLabels[id]}
              </option>
            ))}
        </optgroup>
      </select>
      {goal !== null && doc.scenes[goal] && (
        <button type="button" className="se-open-target" onClick={() => openInEditor(goal)}>
          {t('studio/scene/target/open')}
        </button>
      )}
    </>
  );
}
