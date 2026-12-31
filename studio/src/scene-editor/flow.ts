import { nodeHandles, sceneEdges, type Handle } from './graph';
import type { SceneNode } from './nodes';

/** Uma linha do Roteiro na ordem do fluxo (F3.9). */
export interface FlowRow {
  node: SceneNode;
  /** Quantos níveis de recuo: 0 é o fio principal; cada ramo (opção, caso, hotspot, saída) desce um nível. */
  depth: number;
  /** Rótulo da alça de onde o ramo sai ("Sim", "Caso 1", "else"…) quando esta linha abre um ramo. */
  via?: string;
  /** Outros passos que chegam aqui além do que vem logo acima ("vindo de…"). */
  cameFrom: string[];
  /** O passo não é alcançado a partir do início da cena. */
  unreachable: boolean;
}

type Tr = (key: string, params?: Record<string, string | number>) => string;

/**
 * Ordem do Roteiro: a ordem em que a história é jogada, não a do array.
 *
 * - Segue as arestas a partir do início (`start`, senão o primeiro passo).
 * - Passo com uma saída só continua no mesmo nível; passo com ramos (choice, branch, interact, plugin,
 *   effects com `on_fail`) abre cada destino num nível a mais, na ordem das alças.
 * - Passo que vários ramos alcançam (a junção) fica depois dos ramos, de volta ao nível do passo que ramificou.
 * - Passo já listado não se repete: quem aponta para ele aparece em "vindo de…" nele.
 * - Passos que o início não alcança vão ao final, marcados como inalcançáveis, na ordem do array.
 */
export function flowOrder(nodes: readonly SceneNode[], start?: string, tr?: Tr): FlowRow[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = sceneEdges(nodes);
  const outs = new Map<string, { handle: Handle; target: string }[]>();
  const sources = new Map<string, Set<string>>();
  // ramos na ordem das alças; o "próximo" só entra se nenhum ramo já vai ao mesmo passo
  for (const e of [...edges.filter((x) => x.handle !== 'next'), ...edges.filter((x) => x.handle === 'next')]) {
    const list = outs.get(e.source) ?? [];
    outs.set(e.source, list);
    if (!list.some((o) => o.target === e.target)) list.push({ handle: e.handle, target: e.target });
    if (e.source !== e.target) (sources.get(e.target) ?? sources.set(e.target, new Set()).get(e.target)!).add(e.source);
  }
  const labelOf = (node: SceneNode, handle: Handle): string => nodeHandles(node, tr).find((h) => h.handle === handle)?.label ?? handle;

  const first = start && byId.has(start) ? start : nodes[0]?.id;
  const rows: FlowRow[] = [];
  const placed = new Set<string>();
  const parentOf = new Map<string, string>();
  /** Passos cujos ramos ainda estão sendo percorridos. */
  const open = new Set<string>();

  interface Ctx {
    joins: string[];
  }
  const place = (id: string, depth: number, via?: string): SceneNode => {
    const node = byId.get(id) as SceneNode;
    placed.add(id);
    rows.push({ node, depth, ...(via !== undefined ? { via } : {}), cameFrom: [], unreachable: false });
    return node;
  };
  const ownedByOpenAncestor = (target: string, self: string): boolean =>
    [...open].some((a) => a !== self && (outs.get(a) ?? []).some((o) => o.target === target && o.handle !== 'next' && o.handle !== 'goto'));
  const isJoin = (id: string): boolean => (sources.get(id)?.size ?? 0) > 1;

  /** Percorre o fio a partir de `id`; devolve nada. `ctx` junta as junções que pertencem a um ramo de fora. */
  const walk = (startId: string, depth: number, ctx: Ctx | null, via?: string, parent?: string): void => {
    let id: string | undefined = startId;
    let label = via;
    while (id && !placed.has(id)) {
      if (parent !== undefined) parentOf.set(id, parent);
      const node: SceneNode = place(id, depth, label);
      label = undefined;
      const targets: { handle: Handle; target: string }[] = outs.get(id) ?? [];
      // `goto` do jump é a continuação do fio, não um ramo
      const arms = targets.filter((t) => t.handle !== 'next' && t.handle !== 'goto');
      const next: string | undefined = targets.find((t) => t.handle === 'next' || t.handle === 'goto')?.target;
      parent = id;
      if (arms.length === 0) {
        if (!next || placed.has(next)) return;
        if (ctx && isJoin(next)) {
          if (!ctx.joins.includes(next)) ctx.joins.push(next);
          return;
        }
        id = next;
        continue;
      }
      // passo que ramifica: cada destino num nível a mais; o fio normal (`next`) é tratado como junção
      const inner: Ctx = { joins: [] };
      open.add(id);
      for (const arm of arms) {
        if (placed.has(arm.target)) continue;
        // destino que também é ramo direto de um passo de fora ainda em ramificação: é dele, fica "vindo de…" aqui
        if (ownedByOpenAncestor(arm.target, id)) {
          if (!inner.joins.includes(arm.target)) inner.joins.push(arm.target);
          continue;
        }
        // todo destino direto de um ramo abre o seu ramo aqui; o que outro passo também alcança fica "vindo de…"
        walk(arm.target, depth + 1, inner, labelOf(node, arm.handle), id);
      }
      if (next && !placed.has(next) && !inner.joins.includes(next)) inner.joins.push(next);
      // junções: já podem entrar se todos os passos que chegam nelas foram listados; senão sobem para o ramo de fora
      const pending: string[] = [];
      for (const j of inner.joins) {
        if (placed.has(j)) continue;
        // pronta: todos os que chegam nela já foram listados e nenhum é um passo de fora ainda em ramificação
        const ready = [...(sources.get(j) ?? [])].every((s) => placed.has(s) && (!open.has(s) || s === id));
        if (ready || !ctx) walk(j, depth, ctx, undefined, id);
        else pending.push(j);
      }
      open.delete(id);
      for (const j of pending) if (ctx && !ctx.joins.includes(j)) ctx.joins.push(j);
      return;
    }
  };

  if (first) walk(first, 0, null);
  for (const node of nodes) {
    if (placed.has(node.id)) continue;
    place(node.id, 0);
    (rows[rows.length - 1] as FlowRow).unreachable = true;
  }
  for (const row of rows) {
    const from = [...(sources.get(row.node.id) ?? [])].filter((s) => s !== parentOf.get(row.node.id));
    // sem origem registrada (início, inalcançáveis) não há "vindo de"; com origem, só as que não são o pai do passo
    row.cameFrom = row.unreachable ? [] : from;
  }
  return rows;
}

const numbers = new WeakMap<readonly SceneNode[], { start: string | undefined; of: ReadonlyMap<string, number> }>();

/** O número de cada passo (1, 2, 3…), o mesmo em toda a interface: a ordem do Roteiro, não a do arquivo. */
export function stepNumbers(nodes: readonly SceneNode[], start?: string): ReadonlyMap<string, number> {
  const first = start && nodes.some((n) => n.id === start) ? start : nodes[0]?.id;
  const known = numbers.get(nodes);
  if (known && known.start === first) return known.of;
  const of = new Map(flowOrder(nodes, first).map((row, i) => [row.node.id, i + 1]));
  numbers.set(nodes, { start: first, of });
  return of;
}

/**
 * ↑/↓ no Roteiro movem o passo na ordem do array, que só dita a ordem jogada onde o fluxo segue o array
 * (aresta implícita entre vizinhos no mesmo nível). Onde o destino vem de uma alça (opção, caso, `next`
 * explícito), trocar posições no array não mudaria o que o autor vê, então o botão fica desligado.
 */
/** `edges` evita recalcular as arestas da cena a cada linha (F6.2, #328): quem chama por linha passa as já calculadas. */
export function canMoveInFlow(rows: readonly FlowRow[], nodes: readonly SceneNode[], r: number, dir: -1 | 1, edges: ReturnType<typeof sceneEdges> = sceneEdges(nodes)): boolean {
  const row = rows[r];
  const other = rows[r + dir];
  if (!row || !other || row.unreachable !== other.unreachable) return false;
  const i = nodes.findIndex((n) => n.id === row.node.id);
  const j = nodes.findIndex((n) => n.id === other.node.id);
  if (j !== i + dir) return false;
  const [first, second] = dir === -1 ? [other, row] : [row, other];
  if (first.depth !== second.depth || second.via !== undefined) return false;
  return edges.some((e) => e.source === first.node.id && e.target === second.node.id && e.handle === 'next' && e.implicit);
}
