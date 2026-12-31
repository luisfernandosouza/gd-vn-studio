import type { Command, LogicalDocument, Operation } from '../document';
import { getValue } from '../document';
import { lab } from '../document/label';
import { createScene, sceneNodes, setField } from './commands';
import { sceneEdges } from './graph';
import { TERMINAL_TYPES, type Json, type SceneNode } from './nodes';

/**
 * "Ir para a cena…" numa opção, área clicável ou caso. O formato só liga passos da mesma cena (`goto`), e quem pede outra
 * cena é o passo "Fim da cena" (`then.scene`, Data Model §8.2): estes comandos criam, reaproveitam e limpam esse passo.
 */
export interface TargetArgs {
  sceneId: string;
  nodeId: string;
  /** Caminho do destino dentro do nó, ex.: `/options/@abc/goto`. */
  path: string;
}

/** Cena que o passo pede ao terminar, ou `null`. */
export function sceneOfEnd(node: SceneNode | undefined): string | null {
  const then = node?.then;
  return node?.type === 'end' && then && typeof then === 'object' && typeof (then as Json).scene === 'string' ? ((then as Json).scene as string) : null;
}

/** Passo que só existe para esta ligação: ninguém mais leva a ele e o autor não pôs nada nele. */
function onlyForThis(nodes: SceneNode[], start: unknown, end: SceneNode): boolean {
  if (end.id === start || nodes[0]?.id === end.id) return false;
  if (Object.keys(end).some((k) => !['id', 'type', 'then', 'editor'].includes(k))) return false;
  return sceneEdges(nodes).filter((e) => e.target === end.id).length === 1;
}

function current(doc: LogicalDocument, { sceneId, nodeId, path }: TargetArgs): { nodes: SceneNode[]; own: SceneNode | undefined } {
  const nodes = sceneNodes(doc, sceneId);
  const id = getValue(nodes.find((n) => n.id === nodeId), path);
  const end = nodes.find((n) => n.id === id);
  const mine = end && sceneOfEnd(end) !== null && onlyForThis(nodes, (doc.scenes[sceneId] as Json).start, end);
  return { nodes, own: mine ? end : undefined };
}

/** Aponta para um passo desta cena (ou nenhum) e tira o "Fim da cena" que só servia à ligação antiga. */
export const setTargetNode: Command<TargetArgs & { value: string | undefined }> = {
  id: 'scene.node.target',
  label: (a) => (typeof setField.label === 'function' ? setField.label(a as never) : lab('edit_node')),
  build(doc, a) {
    const { own } = current(doc, a);
    return [...setField.build(doc, a), ...(own && own.id !== a.value ? [{ op: 'remove' as const, path: `/scenes/${a.sceneId}/nodes/@${own.id}` }] : [])];
  },
};

export interface TargetSceneArgs extends TargetArgs {
  target: string;
  /** Id do "Fim da cena" a criar, se nenhum servir. */
  endId: string;
  /** Id de um "Fim da cena" comum, para o último passo não cair no novo. */
  guardId: string;
}

function linkOps(doc: LogicalDocument, a: TargetSceneArgs): Operation[] {
  const { nodes, own } = current(doc, a);
  const base = `/scenes/${a.sceneId}/nodes`;
  const same = nodes.find((n) => sceneOfEnd(n) === a.target && n.ending === undefined);
  if (same) return setTargetNode.build(doc, { ...a, value: same.id });
  if (own) return [{ op: 'replace', path: `${base}/@${own.id}/then`, value: { scene: a.target } }];
  const last = nodes[nodes.length - 1] as SceneNode;
  const falls = !TERMINAL_TYPES.has(last.type) && !last.next;
  return [
    ...(falls ? [{ op: 'add' as const, path: `${base}/-`, value: { id: a.guardId, type: 'end', then: 'schedule' } }] : []),
    { op: 'add', path: `${base}/-`, value: { id: a.endId, type: 'end', then: { scene: a.target } } },
    ...setField.build(doc, { ...a, value: a.endId }),
  ];
}

/** A opção passa a levar a outra cena. */
export const setTargetScene: Command<TargetSceneArgs> = { id: 'scene.node.target_scene', label: lab('link_scene'), build: linkOps };

export interface NewLinkedSceneArgs {
  /** Id e título da cena nova. */
  target: string;
  title: string;
  firstNodeId: string;
}

/** Cena nova no mesmo capítulo, que só toca quando chamada: ela nasce de uma ligação. */
const newSceneOps = (doc: LogicalDocument, from: string, a: NewLinkedSceneArgs): Operation[] =>
  createScene.build(doc, { id: a.target, chapter: ((doc.scenes[from] as Json | undefined)?.chapter as string | null | undefined) ?? null, title: a.title, firstNodeId: a.firstNodeId }).map((op) =>
    op.op === 'add' ? { ...op, value: { ...(op.value as Json), scheduling: { mode: 'manual' } } } : op,
  );

/** Cria a cena e a liga à opção num passo só de desfazer. */
export const createTargetScene: Command<TargetSceneArgs & NewLinkedSceneArgs> = {
  id: 'scene.node.target_new_scene',
  label: lab('create_scene'),
  build: (doc, a) => [...newSceneOps(doc, a.sceneId, a), ...linkOps(doc, a)],
};

/** Cria a cena que o "Fim da cena" passa a pedir. */
export const createThenScene: Command<NewLinkedSceneArgs & { sceneId: string; nodeId: string }> = {
  id: 'scene.node.then_new_scene',
  label: lab('create_scene'),
  build: (doc, a) => [...newSceneOps(doc, a.sceneId, a), ...setField.build(doc, { sceneId: a.sceneId, nodeId: a.nodeId, path: '/then', value: { scene: a.target } })],
};
