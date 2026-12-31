import type { LogicalDocument, Operation } from '../document';
import { applyPatch, VNError, withTests } from '../document';
import { followingNode, sceneEdges } from './graph';
import { TERMINAL_TYPES, type Json, type SceneNode } from './nodes';

export interface MoveNodeArgs {
  sceneId: string;
  nodeId: string;
  toIndex: number;
}

/** O que mover muda no fluxo além do que o autor pediu; a interface avisa (regra D3, F1.5). */
export interface MoveWarnings {
  /** Passos que levam ao passo movido por desvio (opção, caso, salto…) e agora continuam em outro lugar. */
  rerouted: string[];
  /** Passos que o jogo alcançava e deixam de alcançar. */
  unreachable: string[];
}

export interface MovePlan {
  ops: Operation[];
  warnings: MoveWarnings;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

function reachable(nodes: readonly SceneNode[], start: string | undefined): Set<string> {
  const edges = sceneEdges(nodes);
  const seen = new Set<string>();
  const queue = [start && nodes.some((n) => n.id === start) ? start : nodes[0]?.id].filter((v): v is string => !!v);
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.source === id && !seen.has(e.target)) queue.push(e.target);
  }
  return seen;
}

/**
 * Mover um passo no Roteiro (F1.5, #265; regra D3). Mover é recortar o passo de onde está e encaixá-lo no
 * lugar novo: quem vinha antes dele passa a seguir para o que vinha depois, e no lugar novo ele fica entre o
 * vizinho de cima e o que esse vizinho seguia. As ligações dos outros passos não mudam: onde a ligação
 * implícita (passo seguinte do array) mudaria, grava `next` explícito. O que ainda muda no fluxo, e o autor
 * não pediu, volta em `warnings`.
 */
export function planMoveNode(doc: LogicalDocument, { sceneId, nodeId, toIndex }: MoveNodeArgs): MovePlan {
  const scene = doc.scenes[sceneId] as Json | undefined;
  const before = (scene?.nodes ?? []) as SceneNode[];
  const index = before.findIndex((n) => n.id === nodeId);
  if (index < 0) throw new VNError('NOT_FOUND', `/scenes/${sceneId}/nodes/@${nodeId}: nó não existe.`);
  const to = Math.max(0, Math.min(before.length - 1, toIndex));
  const none: MoveWarnings = { rerouted: [], unreachable: [] };
  if (to === index) return { ops: [], warnings: none };

  const moved = before[index] as SceneNode;
  const after = before.filter((n) => n.id !== nodeId);
  after.splice(to, 0, moved);

  const terminal = (n: SceneNode): boolean => TERMINAL_TYPES.has(n.type);
  const implicit = (n: SceneNode): boolean => !terminal(n) && !str(n.next);
  const oldNext = new Map(before.map((n, i) => [n.id, followingNode(before, i)?.id ?? null]));
  // `desired`: para onde cada passo deve seguir depois de mover
  const desired = new Map(oldNext);
  const prev = before[index - 1];
  if (prev && implicit(prev)) desired.set(prev.id, terminal(moved) ? (before[index + 1]?.id ?? null) : (oldNext.get(nodeId) ?? null));
  const above = after[to - 1];
  if (above && implicit(above)) desired.set(above.id, nodeId);
  if (implicit(moved)) desired.set(nodeId, after[to + 1]?.id ?? null);

  const ops: Operation[] = [{ op: 'move', from: `/scenes/${sceneId}/nodes/${index}`, path: `/scenes/${sceneId}/nodes/${to}` }];
  const final = after.map((n) => ({ ...n }));
  final.forEach((n, i) => {
    if (!implicit(n)) return;
    const want = desired.get(n.id) ?? null;
    const got = final[i + 1]?.id ?? null;
    if (want === got || want === null) return;
    ops.push({ op: 'add', path: `/scenes/${sceneId}/nodes/@${n.id}/next`, value: want });
    n.next = want;
  });

  // Início implícito (o primeiro do array): mover não troca o começo da cena sem o autor pedir.
  let start = str(scene?.start);
  if (!start && before[0] && after[0]) {
    const wanted = to === 0 ? nodeId : index === 0 ? (terminal(moved) ? before[1]?.id : (oldNext.get(nodeId) ?? undefined)) : before[0].id;
    if (wanted && wanted !== after[0].id) {
      ops.push({ op: 'add', path: `/scenes/${sceneId}/start`, value: wanted });
      start = wanted;
    }
  }

  const warnings: MoveWarnings = { rerouted: [], unreachable: [] };
  if (!terminal(moved)) {
    const nowNext = followingNode(final, to)?.id ?? null;
    if (nowNext !== oldNext.get(nodeId)) {
      const referrers = sceneEdges(before).filter((e) => e.target === nodeId && !(e.handle === 'next' && e.implicit)).map((e) => e.source);
      warnings.rerouted = [...new Set(referrers)];
    }
  }
  const was = reachable(before, str(scene?.start));
  const now = reachable(final, start);
  warnings.unreachable = before.filter((n) => was.has(n.id) && !now.has(n.id)).map((n) => n.id);
  return { ops, warnings };
}

export interface PlaceNodeArgs {
  sceneId: string;
  nodeId: string;
  /** Passo que fica logo antes; `null` põe no começo da cena. */
  afterId: string | null;
}

/** Soltar aqui faz sentido? Depois de "Ir para" ou "Fim da cena" nada toca, e o começo escolhido pelo autor não muda por arraste. */
export function canPlaceAfter(nodes: readonly SceneNode[], start: string | undefined, nodeId: string, afterId: string | null): boolean {
  if (afterId === null) return !start && nodes[0]?.id !== nodeId;
  const above = nodes.find((n) => n.id === afterId);
  return above !== undefined && above.id !== nodeId && !TERMINAL_TYPES.has(above.type);
}

/**
 * Arrastar um passo no Roteiro: recorta-o de onde está (quem seguia para ele passa a seguir para o que vinha depois) e o
 * encaixa entre `afterId` e o que esse passo seguia, também quando a ligação é explícita (`next`). Opções, casos e outros
 * desvios que levam ao passo continuam levando, e voltam em `warnings`.
 */
export function planPlaceNode(doc: LogicalDocument, { sceneId, nodeId, afterId }: PlaceNodeArgs): MovePlan {
  const base = `/scenes/${sceneId}/nodes`;
  const scene = doc.scenes[sceneId] as Json | undefined;
  const before = (scene?.nodes ?? []) as SceneNode[];
  const index = before.findIndex((n) => n.id === nodeId);
  const moved = before[index];
  if (!moved) throw new VNError('NOT_FOUND', `${base}/@${nodeId}: nó não existe.`);
  const oldStart = str(scene?.start);
  const none: MovePlan = { ops: [], warnings: { rerouted: [], unreachable: [] } };
  if (!canPlaceAfter(before, oldStart, nodeId, afterId)) return none;

  const nextOf = (id: string): string | undefined => followingNode(before, before.findIndex((n) => n.id === id))?.id;
  const oldNext = TERMINAL_TYPES.has(moved.type) ? undefined : nextOf(nodeId);
  const above = afterId === null ? undefined : before.find((n) => n.id === afterId);
  if (above && nextOf(above.id) === nodeId) return none;
  /** O que passa a vir depois do passo no lugar novo. */
  const successor = above ? nextOf(above.id) : before[0]?.id;

  const ops: Operation[] = [];
  const nodesNow = (): SceneNode[] => {
    const now = ops.length > 0 ? applyPatch(doc, withTests(doc, ops)).doc : doc;
    return (now.scenes[sceneId] as Json).nodes as SceneNode[];
  };
  // quem segue para o passo por `next` explícito passa a seguir para o que vinha depois dele
  for (const n of before) {
    if (n.id !== nodeId && n.id !== afterId && n.next === nodeId && oldNext && oldNext !== n.id) ops.push({ op: 'replace', path: `${base}/@${n.id}/next`, value: oldNext });
  }
  if (above && str(above.next)) ops.push({ op: 'remove', path: `${base}/@${above.id}/next` });
  const rest = before.filter((n) => n.id !== nodeId);
  const toIndex = afterId === null ? 0 : rest.findIndex((n) => n.id === afterId) + 1;
  const mid = ops.length > 0 ? applyPatch(doc, withTests(doc, ops)).doc : doc;
  ops.push(...planMoveNode(mid, { sceneId, nodeId, toIndex }).ops);
  if (!TERMINAL_TYPES.has(moved.type)) {
    const now = nodesNow();
    const at = now.findIndex((n) => n.id === nodeId);
    const own = str(now[at]?.next);
    const implicit = now[at + 1]?.id;
    if (successor && implicit !== successor) {
      if (own !== successor) ops.push({ op: own ? 'replace' : 'add', path: `${base}/@${nodeId}/next`, value: successor });
    } else if (own) ops.push({ op: 'remove', path: `${base}/@${nodeId}/next` });
  }

  const final = nodesNow();
  const start = ops.find((o) => o.path === `/scenes/${sceneId}/start`) as { value?: unknown } | undefined;
  const was = reachable(before, oldStart);
  const now = reachable(final, start ? str(start.value) : oldStart);
  const referrers = sceneEdges(before).filter((e) => e.target === nodeId && e.handle !== 'next').map((e) => e.source);
  return { ops, warnings: { rerouted: [...new Set(referrers)], unreachable: before.filter((n) => was.has(n.id) && !now.has(n.id)).map((n) => n.id) } };
}
