import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { connect, runCommand, setPosition } from './commands';
import { useEditor } from './context';
import { stepNumbers } from './flow';
import { organizeGraph, removeNodes } from './multi';
import { stepIcon, stepStyle } from './step-style';
import { layoutNodes, nodeHandles, sceneEdges, type Handle as HandleId } from './graph';
import '../stream-mode/stream-mode.css';
import { canCensor } from '../stream-mode/model';
import { summarizeNode, type SceneNode } from './nodes';

type CardData = { node: SceneNode; number: number; note?: string; summary: string; typeLabel: string; handles: ReturnType<typeof nodeHandles>; band?: string; isStart?: boolean };

function SceneNodeCard({ data, selected }: NodeProps<Node<CardData>>) {
  const t = useT();
  const handles = data.handles;
  return (
    <div className={`se-card${selected ? ' selected' : ''}`} data-type={data.node.type} style={stepStyle(data.node.type)}>
      <Handle type="target" position={Position.Left} />
      <strong>
        {data.number}. <span aria-hidden="true">{stepIcon(data.node.type)}</span> {data.typeLabel}
      </strong>
      {data.isStart && <span className="se-start">{t('studio/scene/start_badge')}</span>}
      {canCensor(data.node) && (data.node.censor === 'only' || data.node.censor === 'skip') && (
        <span className={`sm-band sm-band-${data.node.censor as string}`}>{data.band}</span>
      )}
      <p>{data.summary}</p>
      {data.note && (
        <p className="se-note" title={data.note}>
          {data.note}
        </p>
      )}
      <ul>
        {handles.map(({ handle, label }) => (
          <li key={handle}>
            <span>{label}</span>
            <Handle type="source" id={handle} position={Position.Right} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const nodeTypes = { scene: SceneNodeCard };
const DELETE_KEYS = ['Backspace', 'Delete'];

/** Vista de grafo (React Flow): arrastar move o cartão, puxar de uma alça a outro nó liga o desvio, Backspace desfaz a ligação. */
export function GraphView({ nodes, start, selected, onSelect, onError }: { nodes: SceneNode[]; start?: string; selected: string | null; onSelect: (id: string | null) => void; onError: (e: unknown) => void }) {
  const t = useT();
  const ctx = useEditor();
  const name = (id: string): string => ctx.characters.find((c) => c.id === id)?.name ?? id;
  const sceneTitle = (id: string): string => ctx.scenes.find((s) => s.id === id)?.title ?? id;
  const flowNodes = useMemo<Node<CardData>[]>(() => {
    const pos = layoutNodes(nodes, start);
    const numbers = stepNumbers(nodes, start);
    return nodes.map((node) => ({
      id: node.id,
      type: 'scene',
      position: pos.get(node.id) ?? { x: 0, y: 0 },
      selected: node.id === selected,
      data: {
        node,
        number: numbers.get(node.id) ?? 0,
        note: typeof node.note === 'string' && node.note.trim() ? node.note : undefined,
        summary: summarizeNode(node, name, { t, sceneTitle, activityName: (id) => ctx.activityDefs?.[id]?.name ?? id, stepName: (id) => ctx.nodeLabels[id] ?? id }),
        typeLabel: t(`studio/scene/node/${node.type}`),
        handles: nodeHandles(node, t, (n) => {
          const d = ctx.activityDefs?.[String(n.activity ?? '')];
          return d ? { outcomes: d.outcomes, labels: d.outcome_labels } : undefined;
        }),
        isStart: node.id === start,
        band: node.censor === 'only' ? t('studio/stream/only_censored') : t('studio/stream/only_uncensored'),
      },
    }));
    // `name` e `t` mudam de identidade a cada render sem mudar o resultado
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, start, selected, ctx.characters, ctx.scenes, ctx.activityDefs]);
  // o cartão acompanha o mouse; o documento só recebe a posição ao soltar
  const [cards, setCards] = useState(flowNodes);
  const [source, setSource] = useState(flowNodes);
  if (source !== flowNodes) {
    setSource(flowNodes);
    const measured = new Map(cards.map((c) => [c.id, c.measured]));
    setCards(flowNodes.map((n) => ({ ...n, measured: measured.get(n.id) })));
  }
  const flowEdges = useMemo<Edge[]>(
    () => sceneEdges(nodes).map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.handle, deletable: !e.implicit, animated: !e.implicit, data: { handle: e.handle } })),
    [nodes],
  );
  const run = (fn: () => void): void => {
    try {
      fn();
    } catch (e) {
      onError(e);
    }
  };
  return (
    <div className="se-graph" aria-label={t('studio/scene/view_graph')}>
      <button type="button" className="se-graph-organize" title={t('studio/scene/organize_hint')} onClick={() => run(() => runCommand(ctx.store, organizeGraph, { sceneId: ctx.sceneId }))}>
        {t('studio/scene/organize')}
      </button>
      <ReactFlowProvider key={ctx.sceneId}>
        <ReactFlow
          minZoom={0.1}
          nodes={cards}
          onNodesChange={(changes) => {
            // seleção e remoção passam pelo documento (`onNodeClick`, `onNodesDelete`)
            for (const c of [...changes]) if (c.type !== 'position' && c.type !== 'dimensions') changes.remove(c);
            if (!changes.isEmpty()) setCards((cur) => changes.applyTo(cur));
          }}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          fitView
          deleteKeyCode={DELETE_KEYS}
          nodesConnectable
          onNodeClick={(_, n) => onSelect(n.id)}
          onPaneClick={() => onSelect(null)}
          onNodeDragStop={(_, n) => run(() => runCommand(ctx.store, setPosition, { sceneId: ctx.sceneId, nodeId: n.id, x: n.position.x, y: n.position.y }))}
          onConnect={(c: Connection) => run(() => runCommand(ctx.store, connect, { sceneId: ctx.sceneId, nodeId: c.source, handle: (c.sourceHandle ?? 'next') as HandleId, target: c.target }))}
          onBeforeDelete={async ({ nodes: gone, edges }) => {
            // Apagar um passo leva as ligações dele junto (o `removeNodes` religa o fluxo): só as ligações soltas passam por aqui.
            const ids = new Set(gone.map((n) => n.id));
            return { nodes: ids.size >= ctx.nodeIds.length ? [] : gone, edges: edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)) };
          }}
          onNodesDelete={(gone) => run(() => runCommand(ctx.store, removeNodes, { sceneId: ctx.sceneId, nodeIds: gone.map((n) => n.id) }))}
          onEdgesDelete={(edges) => run(() => edges.forEach((e) => runCommand(ctx.store, connect, { sceneId: ctx.sceneId, nodeId: e.source, handle: (e.data?.handle ?? 'next') as HandleId, target: null })))}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
}
