import { getValue } from '../document';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { addItem, removeItem, runCommand, setBackgroundSource, setField, type AddItemArgs } from './commands';
import { useEditor } from './context';
import { Field } from './fields';
import { canCensor } from '../stream-mode/model';
import { NODE_SPECS, type FieldSpec } from './inspector-spec';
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
  const list = source === 'asset' ? ctx.assets : ctx.sets;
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
        <select aria-label={t(`studio/scene/f/${source}`)} value={value} onChange={(e) => change(source, e.target.value)}>
          <option value="">—</option>
          {list.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function EndThen({ node }: { node: SceneNode }) {
  const t = useT();
  const ctx = useEditor();
  const then = node.then;
  const scene = typeof then === 'object' && then !== null ? String((then as Json).scene ?? '') : null;
  const current = scene !== null ? 'scene' : typeof then === 'string' ? then : 'schedule';
  const set = (value: unknown): void => runCommand(ctx.store, setField, { sceneId: ctx.sceneId, nodeId: node.id, path: '/then', value });
  return (
    <>
      <label className="se-field">
        <span>{t('studio/scene/f/then')}</span>
        <select
          aria-label={t('studio/scene/f/then')}
          value={current}
          onChange={(e) => set(e.target.value === 'scene' ? { scene: ctx.scenes[0]?.id ?? '' } : e.target.value)}
        >
          {['schedule', 'scene', 'end_chapter', 'end_game'].map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
      {scene !== null && (
        <label className="se-field">
          <span>{t('studio/scene/f/then_scene')}</span>
          <select aria-label={t('studio/scene/f/then_scene')} value={scene} onChange={(e) => set({ scene: e.target.value })}>
            {ctx.scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/** Inspetor do nó selecionado: campos do tipo (inspector-spec.ts), listas (opções, casos, áreas) e os campos comuns. */
export function NodeInspector({ node }: { node: SceneNode }) {
  const t = useT();
  const ctx = useEditor();
  const spec = NODE_SPECS[node.type as NodeType];
  if (!spec) return null;
  const items = (getValue(node, `/${spec.list?.key ?? 'none'}`) as (Json & { id: string })[] | undefined) ?? [];
  const fallbackTarget = ctx.nodeIds.find((id) => id !== node.id) ?? node.id;
  const itemTitle = (item: Json, i: number): string => String(item.text ?? item.label ?? '') || `${i + 1}`;
  return (
    <div className="se-inspector" data-node={node.id}>
      <h3>{t(`studio/scene/node/${node.type}`)}</h3>
      {node.type === 'background' && <BackgroundSource node={node} />}
      {spec.fields.map((f) => (
        <Field key={f.path} node={node} spec={f} />
      ))}
      {spec.list && (
        <fieldset>
          <legend>{t(`studio/scene/list/${spec.list.key}`)}</legend>
          {items.map((item, i) => (
            <div key={item.id} className="se-item" data-item={item.id}>
              <strong>{itemTitle(item, i)}</strong>
              {spec.list!.fields.map((f) => (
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
      {spec.after?.map((f) => (
        <Field key={f.path} node={node} spec={f} />
      ))}
      {node.type === 'end' && <EndThen node={node} />}
      {!TERMINAL_TYPES.has(node.type) && <Field node={node} spec={NEXT} />}
      {canCensor(node) && <Field node={node} spec={CENSOR} />}
      {node.type === 'hide' && <small className="se-hint">Para esconder a personagem só no modo stream, marque o passo que a mostra.</small>}
      <Field node={node} spec={NOTE} />
    </div>
  );
}
