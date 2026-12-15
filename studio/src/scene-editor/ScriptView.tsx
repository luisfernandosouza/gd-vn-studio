import { useState } from 'react';
import { useT } from '../i18n';
import { uuidv7 } from '../project-manager/ids';
import { addNode, moveNode, removeNode, runCommand } from './commands';
import { useEditor } from './context';
import { planMoveNode } from './move';
import { Field } from './fields';
import { NODE_TYPES, summarizeNode, type NodeType, type SceneNode } from './nodes';
import { NODE_SPECS } from './inspector-spec';
import '../stream-mode/stream-mode.css';
import { canCensor, stepView, viewText } from '../stream-mode/model';
import { useStreamView } from '../stream-mode/view';

export function AddNodeMenu({ afterId, label }: { afterId?: string; label?: string }) {
  const t = useT();
  const { store, sceneId } = useEditor();
  return (
    <select
      className="se-add"
      aria-label={label ?? t('studio/scene/add_step')}
      value=""
      onChange={(e) => {
        if (e.target.value) runCommand(store, addNode, { sceneId, type: e.target.value as NodeType, id: uuidv7(), itemId: uuidv7(), companionId: uuidv7(), afterId, beforeFinalEnd: afterId === undefined });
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
export function ScriptView({ nodes, start, selected, onSelect, onError }: { nodes: SceneNode[]; start?: string; selected: string | null; onSelect: (id: string) => void; onError: (e: unknown) => void }) {
  const t = useT();
  const ctx = useEditor();
  const stream = useStreamView((s) => s.on);
  const name = (id: string): string => ctx.characters.find((c) => c.id === id)?.name ?? id;
  const sceneTitle = (id: string): string => ctx.scenes.find((s) => s.id === id)?.title ?? id;
  const tr = { t, sceneTitle, stepName: (id: string) => ctx.nodeLabels[id] ?? id };
  const [moveNotice, setMoveNotice] = useState<string[]>([]);
  // F5.11: o filtro mostra só os passos com anotação do autor (a anotação em si aparece sob cada passo).
  const [onlyNotes, setOnlyNotes] = useState(false);
  const noteOf = (n: SceneNode): string => (typeof n.note === 'string' ? n.note : '');
  const withNotes = nodes.filter((n) => noteOf(n).trim() !== '').length;
  const act = (fn: () => void) => (): void => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  // Mover avisa o que muda no fluxo além da troca pedida (F1.5, regra D3); Ctrl+Z desfaz.
  const move = (nodeId: string, toIndex: number) =>
    act(() => {
      const { warnings } = planMoveNode(ctx.store.getState().doc, { sceneId: ctx.sceneId, nodeId, toIndex });
      runCommand(ctx.store, moveNode, { sceneId: ctx.sceneId, nodeId, toIndex });
      const label = (id: string): string => (ctx.nodeLabels[id] ?? id).replace(/^\d+\.\s*/, '');
      const moved = label(nodeId);
      const notes: string[] = [];
      if (warnings.rerouted.length) notes.push(t('studio/scene/move/rerouted', { step: moved, from: warnings.rerouted.map(label).join(', ') }));
      if (warnings.unreachable.length) notes.push(t('studio/scene/move/unreachable', { steps: warnings.unreachable.map(label).join(', ') }));
      setMoveNotice(notes);
    });
  return (
    <>
    {moveNotice.length > 0 && (
      <div className="se-move-notice" role="status">
        {moveNotice.map((n) => (
          <p key={n}>{n}</p>
        ))}
        <p>{t('studio/scene/move/undo_hint')}</p>
        <button type="button" onClick={() => setMoveNotice([])}>
          {t('studio/scene/move/dismiss')}
        </button>
      </div>
    )}
    {withNotes > 0 && (
      <label className="se-notes-filter">
        <input type="checkbox" checked={onlyNotes} onChange={(e) => setOnlyNotes(e.target.checked)} />
        {t('studio/scene/notes_filter', { count: withNotes })}
      </label>
    )}
    <ol className="se-script" aria-label={t('studio/scene/view_script')}>
      {nodes.map((node, i) => {
        if (onlyNotes && noteOf(node).trim() === '') return null;
        const skipped = stepView(stream, node) === 'skipped';
        const band = node.censor === 'only' ? t('studio/stream/only_censored') : node.censor === 'skip' ? t('studio/stream/only_uncensored') : null;
        const speaker = typeof node.speaker === 'string' && node.speaker ? `${name(node.speaker)}: ` : '';
        return (
        <li key={node.id} data-node={node.id} className={node.id === selected ? 'selected' : undefined}>
          <div className="se-row" onClick={() => onSelect(node.id)}>
            <span className="se-type">{t(`studio/scene/node/${node.type}`)}</span>
            {node.id === start && <span className="se-start">{t('studio/scene/start_badge')}</span>}
            {band && canCensor(node) && (
              <span className={`sm-band sm-band-${node.censor as string}`} title={t('studio/nav/stream_mark')}>
                {band}
              </span>
            )}
            {stream ? (
              <span className={`se-summary${skipped ? ' sm-skipped' : ''}`} data-stream-view={skipped ? 'skipped' : 'shown'}>
                {node.type === 'line' ? speaker + viewText(true, node.text, node.censored_text) : summarizeNode({ ...node, prompt: viewText(true, node.prompt, node.censored_prompt) }, name, tr)}
                {skipped && ` ${t('studio/scene/stream_skipped')}`}
              </span>
            ) : node.type === 'line' ? (
              <span className="se-inline" onClick={(e) => e.stopPropagation()}>
                <Field node={node} spec={NODE_SPECS.line.fields[0]!} />
                <Field node={node} spec={NODE_SPECS.line.fields[1]!} />
              </span>
            ) : (
              <span className="se-summary">{summarizeNode(node, name, tr)}</span>
            )}
            <span className="se-actions" onClick={(e) => e.stopPropagation()}>
              <button type="button" aria-label={t('studio/scene/move_up')} disabled={i === 0} onClick={move(node.id, i - 1)}>
                ↑
              </button>
              <button type="button" aria-label={t('studio/scene/move_down')} disabled={i === nodes.length - 1} onClick={move(node.id, i + 1)}>
                ↓
              </button>
              <button type="button" aria-label={t('studio/scene/remove')} onClick={act(() => runCommand(ctx.store, removeNode, { sceneId: ctx.sceneId, nodeId: node.id }))}>
                ✕
              </button>
            </span>
          </div>
          {noteOf(node).trim() !== '' && (
            <p className="se-note" onClick={() => onSelect(node.id)}>
              {noteOf(node)}
            </p>
          )}
          <AddNodeMenu afterId={node.id} label={t('studio/scene/insert_after')} />
        </li>
        );
      })}
    </ol>
    </>
  );
}
