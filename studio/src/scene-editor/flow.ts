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
  for (const e of edges) {
    const list = outs.get(e.source) ?? [];
    // um mesmo destino por alça só conta uma vez por passo (duas opções para o mesmo lugar são um ramo só)
    if (!list.some((o) => o.target === e.target)) list.push({ handle: e.handle, target: e.target });
    outs.set(e.source, list);
    if (e.source !== e.target) (sources.get(e.target) ?? sources.set(e.target, new Set()).get(e.target)!).add(e.source);
  }
  const labelOf = (node: SceneNode, handle: Handle): string => nodeHandles(node, tr).find((h) => h.handle === handle)?.label ?? handle;

  const first = start && byId.has(start) ? start : nodes[0]?.id;
  const rows: FlowRow[] = [];
  const placed = new Set<string>();
  const parentOf = new Map<string, string>();

  interface Ctx {
    joins: string[];
  }
  const place = (id: string, depth: number, via?: string): SceneNode => {
    const node = byId.get(id) as SceneNode;
    placed.add(id);
    rows.push({ node, depth, ...(via !== undefined ? { via } : {}), cameFrom: [], unreachable: false });
    return node;
  };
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
      const arms = targets.filter((t) => t.handle !== 'next');
      const next: string | undefined = targets.find((t) => t.handle === 'next')?.target;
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
      for (const arm of arms) {
        if (placed.has(arm.target)) continue;
        if (isJoin(arm.target) && arm.target !== next) {
          // destino compartilhado com outro passo: fica depois dos ramos (ou com o ramo de fora)
          if (!inner.joins.includes(arm.target)) inner.joins.push(arm.target);
          continue;
        }
        walk(arm.target, depth + 1, inner, labelOf(node, arm.handle), id);
      }
      if (next && !placed.has(next) && !inner.joins.includes(next)) inner.joins.push(next);
      // junções: já podem entrar se todos os passos que chegam nelas foram listados; senão sobem para o ramo de fora
      const pending: string[] = [];
      for (const j of inner.joins) {
        if (placed.has(j)) continue;
        const ready = [...(sources.get(j) ?? [])].every((s) => placed.has(s));
        if (ready || !ctx) walk(j, depth, ctx, undefined, id);
        else pending.push(j);
      }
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
