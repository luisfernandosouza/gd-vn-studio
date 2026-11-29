import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { addNode, moveNode, removeNode, runCommand } from './commands';
import { useEditor } from './context';
import { Field } from './fields';
import { NODE_TYPES, summarizeNode, type NodeType, type SceneNode } from './nodes';
import { NODE_SPECS } from './inspector-spec';

export function AddNodeMenu({ afterId, label }: { afterId?: string; label?: string }) {
  const t = useT();
  const { store, sceneId } = useEditor();
  return (
    <select
      className="se-add"
      aria-label={label ?? t('studio/scene/add_step')}
      value=""
      onChange={(e) => {
        if (e.target.value) runCommand(store, addNode, { sceneId, type: e.target.value as NodeType, id: uuidv7(), afterId });
      }}
    >
      <option value="">＋ {label ?? t('studio/scene/add_step')}</option>
      {NODE_TYPES.map((type) => (
        <option key={type} value={type}>
          {t(`studio/scene/node/${type}`)}
        </option>
      ))}
    </select>
  );
}

/** Vista de roteiro: a lista plana de nós na ordem do array, com a fala editável na própria linha. */
export function ScriptView({ nodes, selected, onSelect, onError }: { nodes: SceneNode[]; selected: string | null; onSelect: (id: string) => void; onError: (e: unknown) => void }) {
  const t = useT();
  const ctx = useEditor();
  const name = (id: string): string => ctx.characters.find((c) => c.id === id)?.name ?? id;
  const act = (fn: () => void) => (): void => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  return (
    <ol className="se-script" aria-label={t('studio/scene/view_script')}>
      {nodes.map((node, i) => (
        <li key={node.id} data-node={node.id} className={node.id === selected ? 'selected' : undefined}>
          <div className="se-row" onClick={() => onSelect(node.id)}>
            <span className="se-type">{t(`studio/scene/node/${node.type}`)}</span>
            {node.type === 'line' ? (
              <span className="se-inline" onClick={(e) => e.stopPropagation()}>
                <Field node={node} spec={NODE_SPECS.line.fields[0]!} />
                <Field node={node} spec={NODE_SPECS.line.fields[1]!} />
              </span>
            ) : (
              <span className="se-summary">{summarizeNode(node, name)}</span>
            )}
            <span className="se-actions" onClick={(e) => e.stopPropagation()}>
              <button type="button" aria-label={t('studio/scene/move_up')} disabled={i === 0} onClick={act(() => runCommand(ctx.store, moveNode, { sceneId: ctx.sceneId, nodeId: node.id, toIndex: i - 1 }))}>
                ↑
              </button>
              <button type="button" aria-label={t('studio/scene/move_down')} disabled={i === nodes.length - 1} onClick={act(() => runCommand(ctx.store, moveNode, { sceneId: ctx.sceneId, nodeId: node.id, toIndex: i + 1 }))}>
                ↓
              </button>
              <button type="button" aria-label={t('studio/scene/remove')} onClick={act(() => runCommand(ctx.store, removeNode, { sceneId: ctx.sceneId, nodeId: node.id }))}>
                ✕
              </button>
            </span>
          </div>
          <AddNodeMenu afterId={node.id} label={t('studio/scene/insert_after')} />
        </li>
      ))}
    </ol>
  );
}
