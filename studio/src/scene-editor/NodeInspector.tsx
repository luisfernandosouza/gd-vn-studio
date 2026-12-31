import { getValue } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { addItem, removeItem, runCommand, setBackgroundSource, setField, setSceneField, type AddItemArgs } from './commands';
import { useEditor } from './context';
import { Field } from './fields';
import { MiniStage } from './MiniStage';
import { requestableScenes } from '../story/structure';
import { openInEditor } from '../story/use-scene-menu';
import { AssetPicker } from './pickers';
import { createThenScene } from './scene-target';
import { canCensor } from '../stream-mode/model';
import { useStreamView } from '../stream-mode/view';
import { fieldsFor, NODE_SPECS, type FieldSpec } from './inspector-spec';
import { TERMINAL_TYPES, type Json, type NodeType, type SceneNode } from './nodes';

const NEXT: FieldSpec = { path: '/next', kind: 'node', optional: true };
const NOTE: FieldSpec = { path: '/note', kind: 'textarea', optional: true };
const CENSOR: FieldSpec = { path: '/censor', kind: 'enum', optional: true, options: ['skip', 'only'] };

function newItem(list: AddItemArgs['list'], fallbackTarget: string): AddItemArgs['item'] {
  const id = uuidv7();
  if (list === 'options') return { id, text: '' };
  if (list === 'cases') return { id, conditions: [], goto: fallbackTarget };
  return { id, area: { rect: [0.4, 0.4, 0.2, 0.2] } };
}

function BackgroundSource({ node }: { node: SceneNode }) {
  const t = useT();
  const ctx = useEditor();
  const source: 'asset' | 'set' = node.set !== undefined ? 'set' : 'asset';
  const value = String(node[source] ?? '');
  const change = (next: 'asset' | 'set', v: string): void => runCommand(ctx.store, setBackgroundSource, { sceneId: ctx.sceneId, nodeId: node.id, source: next, value: v });
  return (
    <>
      <label className="se-field">
        <span>{t('studio/scene/f/source')}</span>
        <select aria-label={t('studio/scene/f/source')} value={source} onChange={(e) => change(e.target.value as 'asset' | 'set', '')}>
          <option value="asset">{t('studio/scene/f/asset')}</option>
          <option value="set">{t('studio/scene/f/set')}</option>
        </select>
      </label>
      <label className="se-field">
        <span>{t(`studio/scene/f/${source}`)}</span>
        {source === 'asset' ? (
          <AssetPicker label={t('studio/scene/f/asset')} value={value} kinds="image" first="background" onChange={(v) => change('asset', v)} />
        ) : (
          <select aria-label={t('studio/scene/f/set')} value={value} onChange={(e) => change('set', e.target.value)}>
            <option value="">—</option>
            {ctx.sets.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        )}
      </label>
    </>
  );
}

const NEW_SCENE = '__new__';
const THEN_OPTIONS = ['schedule', 'scene', 'end_chapter', 'end_game'] as const;

/** O campo "Depois" do passo Fim (F1.4, #264): um só campo, e a cena pedida vem do mesmo capítulo. */
function EndThen({ node }: { node: SceneNode }) {
  const t = useT();
  const ctx = useEditor();
  const then = node.then;
  const scene = typeof then === 'object' && then !== null ? String((then as Json).scene ?? '') : null;
  const current = scene !== null ? 'scene' : typeof then === 'string' ? then : 'schedule';
  const chapter = ctx.scenes.find((s) => s.id === ctx.sceneId)?.chapter ?? null;
  const allowed = requestableScenes(ctx.scenes, chapter);
  // Prefere outra cena: pedir a própria cena raramente é o que se quer.
  const firstTarget = allowed.find((s) => s.id !== ctx.sceneId) ?? allowed[0];
  const outside = scene !== null && scene !== '' && !allowed.some((s) => s.id === scene) ? scene : null;
  const set = (value: unknown): void => runCommand(ctx.store, setField, { sceneId: ctx.sceneId, nodeId: node.id, path: '/then', value });
  const choose = (option: string): void => {
    if (option !== 'scene') set(option);
    else if (firstTarget) set({ scene: firstTarget.id });
  };
  const create = (): void => runCommand(ctx.store, createThenScene, { sceneId: ctx.sceneId, nodeId: node.id, target: uuidv7(), firstNodeId: uuidv7(), title: t('studio/scene/default_title') });
  const sceneTitle = (id: string): string => ctx.scenes.find((s) => s.id === id)?.title ?? id;
  return (
    <>
      <label className="se-field">
        <span>{t('studio/scene/f/then')}</span>
        <select aria-label={t('studio/scene/f/then')} value={current} onChange={(e) => choose(e.target.value)}>
          {THEN_OPTIONS.map((o) => (
            <option key={o} value={o} disabled={o === 'scene' && !firstTarget && current !== 'scene'}>
              {t(`studio/scene/then/${o}`)}
            </option>
          ))}
          {!THEN_OPTIONS.includes(current as (typeof THEN_OPTIONS)[number]) && <option value={current}>{current}</option>}
        </select>
      </label>
      {!allowed.some((s) => s.id !== ctx.sceneId) && current !== 'scene' && (
        <small className="se-hint">
          {t('studio/scene/then/no_scene')}{' '}
          <button type="button" onClick={create}>
            {t('studio/scene/target/new')}
          </button>
        </small>
      )}
      {scene !== null && (
        <label className="se-field">
          <span>{t('studio/scene/f/then_scene')}</span>
          <select aria-label={t('studio/scene/f/then_scene')} value={scene} onChange={(e) => (e.target.value === NEW_SCENE ? create() : set({ scene: e.target.value }))}>
            {scene === '' && <option value="">—</option>}
            {allowed.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
            {outside !== null && <option value={outside}>{t('studio/scene/then/other_chapter', { scene: sceneTitle(outside) })}</option>}
            <option value={NEW_SCENE}>{t('studio/scene/target/new')}</option>
          </select>
          {ctx.scenes.some((s) => s.id === scene) && scene !== ctx.sceneId && (
            <button type="button" className="se-open-target" onClick={() => openInEditor(scene)}>
              {t('studio/scene/target/open')}
            </button>
          )}
        </label>
      )}
    </>
  );
}

/** F3.5 (#297): escolhe em qual passo a cena começa. Escolher o primeiro passo apaga `start` (é o padrão). */
function StartControl({ node, start }: { node: SceneNode; start?: string }) {
  const t = useT();
  const ctx = useEditor();
  if (node.id === start) return <span className="se-start">{t('studio/scene/start_badge')}</span>;
  const first = ((ctx.store.getState().doc.scenes[ctx.sceneId] as Json | undefined)?.nodes as SceneNode[] | undefined)?.[0]?.id;
  return (
    <button type="button" className="se-start-btn" onClick={() => runCommand(ctx.store, setSceneField, { sceneId: ctx.sceneId, path: '/start', value: node.id === first ? undefined : node.id })}>
      {t('studio/scene/start_here')}
    </button>
  );
}

/** Inspetor do nó selecionado: campos do tipo (inspector-spec.ts), listas (opções, casos, áreas) e os campos comuns. */
export function NodeInspector({ node, start }: { node: SceneNode; start?: string }) {
  const t = useT();
  const ctx = useEditor();
  const spec = NODE_SPECS[node.type as NodeType];
  if (!spec) return null;
  const items = (getValue(node, `/${spec.list?.key ?? 'none'}`) as (Json & { id: string })[] | undefined) ?? [];
  const fallbackTarget = ctx.nodeIds[ctx.nodeIds.indexOf(node.id) + 1] ?? ctx.nodeIds.find((id) => id !== node.id) ?? node.id;
  const shown = (list: readonly FieldSpec[]): FieldSpec[] => (ctx.stream === false ? list.filter((f) => !f.path.includes('censored_')) : [...list]);
  const hidesStream = ctx.stream === false && (canCensor(node) || [...spec.fields, ...(spec.list?.fields ?? []), ...(spec.after ?? [])].some((f) => f.path.includes('censored_')));
  const itemTitle = (item: Json, i: number): string => String(item.text ?? item.label ?? '') || `${i + 1}`;
  return (
    <div className="se-inspector" data-node={node.id}>
      <h3>{t(`studio/scene/node/${node.type}`)}</h3>
      <StartControl node={node} start={start} />
      <MiniStage node={node} />
      {node.type === 'background' && <BackgroundSource node={node} />}
      {shown(fieldsFor(node)).map((f) => (
        <Field key={f.path} node={node} spec={f} />
      ))}
      {spec.list && (
        <fieldset>
          <legend>{t(`studio/scene/list/${spec.list.key}`)}</legend>
          {items.map((item, i) => (
            <div key={item.id} className="se-item" data-item={item.id}>
              <strong>{itemTitle(item, i)}</strong>
              {shown(spec.list!.fields).map((f) => (
                <Field key={f.path} node={node} spec={f} base={`/${spec.list!.key}/@${item.id}`} />
              ))}
              <button type="button" onClick={() => runCommand(ctx.store, removeItem, { sceneId: ctx.sceneId, nodeId: node.id, list: spec.list!.key, itemId: item.id })}>
                {t('studio/scene/remove')}
              </button>
            </div>
          ))}
          <button type="button" onClick={() => runCommand(ctx.store, addItem, { sceneId: ctx.sceneId, nodeId: node.id, list: spec.list!.key, item: newItem(spec.list!.key, fallbackTarget) })}>
            {t(`studio/scene/add_${spec.list.key}`)}
          </button>
        </fieldset>
      )}
      {shown(spec.after ?? []).map((f) => (
        <Field key={f.path} node={node} spec={f} />
      ))}
      {node.type === 'end' && <EndThen node={node} />}
      {!TERMINAL_TYPES.has(node.type) && <Field node={node} spec={NEXT} />}
      {canCensor(node) && ctx.stream !== false && <Field node={node} spec={CENSOR} />}
      {node.type === 'hide' && <small className="se-hint">{t('studio/nav/hide_hint')}</small>}
      <Field node={node} spec={NOTE} />
      {hidesStream && (
        <button type="button" className="se-stream-more" onClick={() => useStreamView.getState().showFields()}>
          {t('studio/scene/stream_fields')}
        </button>
      )}
    </div>
  );
}
