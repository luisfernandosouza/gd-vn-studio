import type { Command, LogicalDocument, Operation } from '../document';
import { applyPatch, VNError, withTests } from '../document';
import { lab } from '../document/label';
import { addNode, removeNode, sceneNodes, setField } from './commands';
import type { Json, NodeType, SceneNode } from './nodes';

/**
 * Comandos sobre vários passos (F5.1, #315). Cada um monta as operações passo a passo, aplicando as anteriores a uma cópia do
 * documento, e devolve tudo junto: o `applyEdit` grava como um único passo de desfazer.
 */

/** Aplica `build(cur, item)` a cada item em sequência, cada um sobre o resultado do anterior. */
export function sequence<T>(doc: LogicalDocument, items: readonly T[], build: (cur: LogicalDocument, item: T, i: number) => Operation[]): Operation[] {
  let cur = doc;
  const all: Operation[] = [];
  items.forEach((item, i) => {
    const ops = build(cur, item, i);
    all.push(...ops);
    cur = applyPatch(cur, withTests(cur, ops)).doc as LogicalDocument;
  });
  return all;
}

export interface NodesRef {
  sceneId: string;
  nodeIds: string[];
}

/** Apaga vários passos, religando o fluxo de cada um como `removeNode` faz. */
export const removeNodes: Command<NodesRef> = {
  id: 'scene.node.remove_many',
  label: lab('remove_nodes'),
  build(doc, { sceneId, nodeIds }) {
    const present = new Set(sceneNodes(doc, sceneId).map((n) => n.id));
    const ids = nodeIds.filter((id) => present.has(id));
    if (ids.length >= present.size) throw new VNError('VALIDATION_FAILED', 'Uma cena precisa de ao menos um nó.');
    return sequence(doc, ids, (cur, nodeId) => removeNode.build(cur, { sceneId, nodeId }));
  },
};

const REF_KEYS = new Set(['next', 'goto', 'else', 'on_fail', 'on_error']);

/** Cópia profunda do passo com ids novos: os itens (opções, casos, áreas) ganham id novo e as ligações entre os passos copiados são refeitas. */
export function cloneForPaste(node: SceneNode, remap: Map<string, string>, newId: (old: string) => string, exists: (id: string) => boolean = () => true, onDrop: () => void = () => {}): SceneNode {
  const walk = (value: unknown, key: string | null, inOutcomes: boolean): unknown => {
    if (Array.isArray(value)) return value.map((v) => walk(v, key, inOutcomes));
    if (!value || typeof value !== 'object') {
      if (typeof value === 'string' && (inOutcomes || (key !== null && REF_KEYS.has(key)))) return remap.get(value) ?? value;
      return value;
    }
    const out: Json = {};
    for (const [k, v] of Object.entries(value as Json)) {
      if (k === 'id' && typeof v === 'string' && key !== null && ['options', 'cases', 'hotspots'].includes(key)) out[k] = newId(v);
      else if (typeof v === 'string' && (inOutcomes || REF_KEYS.has(k)) && !remap.has(v) && !exists(v)) onDrop();
      else out[k] = walk(v, k, inOutcomes || k === 'outcomes');
    }
    return out;
  };
  const copy = walk(node, null, false) as SceneNode;
  copy.id = remap.get(node.id) ?? node.id;
  return copy;
}

export interface PasteArgs {
  sceneId: string;
  /** Passos copiados, na ordem em que entram. */
  nodes: SceneNode[];
  /** Os passos copiados entram depois deste; ausente = no fim da cena. */
  afterId?: string;
  /** Gera ids novos (injetado para o teste). */
  newId: () => string;
  /** Chamado uma vez por ligação a passo inexistente na cena de destino, que a cópia descarta. */
  onDrop?: () => void;
}

/** Cola (ou duplica) passos com ids novos, na ordem, no mesmo passo de desfazer. */
export const pasteNodes: Command<PasteArgs> = {
  id: 'scene.node.paste',
  label: lab('paste_nodes'),
  build(doc, { sceneId, nodes, afterId, newId, onDrop }) {
    const here = new Set(sceneNodes(doc, sceneId).map((n) => n.id));
    const remap = new Map(nodes.map((n) => [n.id, newId()]));
    const copies = nodes.map((n) => cloneForPaste(n, remap, () => newId(), (id) => here.has(id), onDrop));
    let prev = afterId;
    return sequence(doc, copies, (cur, copy) => {
      const { id, type, ...fields } = copy;
      const ops = addNode.build(cur, { sceneId, type: type as NodeType, id, ...(prev !== undefined ? { afterId: prev } : { beforeFinalEnd: true }), fields: fields as Json });
      prev = id;
      return ops;
    });
  },
};

/** Marca vários passos de uma vez para o modo stream (`censor`): `only`, `skip` ou nada. */
export const setCensorMany: Command<NodesRef & { value: 'only' | 'skip' | undefined }> = {
  id: 'scene.node.censor_many',
  label: lab('censor_nodes'),
  build(doc, { sceneId, nodeIds, value }) {
    return sequence(doc, nodeIds, (cur, nodeId) => setField.build(cur, { sceneId, nodeId, path: '/censor', value }));
  },
};

let clipboard: SceneNode[] = [];
/** Área de transferência dos passos copiados (só dentro do Studio; vale entre cenas). */
export const stepClipboard = {
  set: (nodes: SceneNode[]): void => {
    clipboard = structuredClone(nodes);
  },
  get: (): SceneNode[] => structuredClone(clipboard),
  size: (): number => clipboard.length,
};

/** "Organizar" do Grafo (F5.3): apaga as posições salvas (`editor.x/y`) para o layout automático valer de novo, num só passo de desfazer. */
export const organizeGraph: Command<{ sceneId: string }> = {
  id: 'scene.graph.organize',
  label: lab('organize_graph'),
  build(doc, { sceneId }) {
    const ops: Operation[] = [];
    for (const node of sceneNodes(doc, sceneId)) {
      const ed = node.editor as Json | undefined;
      if (!ed || (typeof ed.x !== 'number' && typeof ed.y !== 'number')) continue;
      const rest = Object.keys(ed).filter((k) => k !== 'x' && k !== 'y');
      const base = `/scenes/${sceneId}/nodes/@${node.id}/editor`;
      if (rest.length === 0) ops.push({ op: 'remove', path: base });
      else for (const k of ['x', 'y']) if (k in ed) ops.push({ op: 'remove', path: `${base}/${k}` });
    }
    return ops;
  },
};
