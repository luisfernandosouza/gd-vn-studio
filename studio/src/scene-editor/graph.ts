import { TERMINAL_TYPES, type Json, type SceneNode } from './nodes';

/** Alça de saída de um nó: de onde a aresta sai. `next` é o fluxo normal; as outras são desvios. */
export type Handle = 'next' | 'goto' | 'else' | 'on_fail' | 'on_error' | 'exit' | `case:${string}` | `option:${string}` | `hotspot:${string}` | `outcome:${string}`;

export interface SceneEdge {
  id: string;
  source: string;
  target: string;
  handle: Handle;
  /** `true` quando o destino é só o nó seguinte do array (nada gravado no JSON). */
  implicit: boolean;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);

/** Nó seguinte no fluxo normal: `next` explícito, senão o seguinte do array (o último termina a cena). */
export function followingNode(nodes: readonly SceneNode[], index: number): { id: string; implicit: boolean } | null {
  const node = nodes[index];
  if (!node) return null;
  const explicit = str(node.next);
  if (explicit) return { id: explicit, implicit: false };
  const following = nodes[index + 1];
  return following ? { id: following.id, implicit: true } : null;
}

/** Toda opção tem destino e alguma está sempre visível: o jogo nunca cai no passo de baixo (Data Model §8.2). */
const alwaysLeaves = (node: SceneNode): boolean => {
  if (node.type !== 'choice') return false;
  const options = list(node.options);
  return options.length > 0 && options.every((o) => !!str(o.goto)) && options.some((o) => o.visible_if === undefined);
};

/** Todas as arestas da cena (Data Model §8.2): sequência, `next`, `goto`, `else`, opções, hotspots, plugin. */
export function sceneEdges(nodes: readonly SceneNode[]): SceneEdge[] {
  const ids = new Set(nodes.map((n) => n.id));
  const edges: SceneEdge[] = [];
  const add = (source: string, target: string | undefined, handle: Handle, implicit = false): void => {
    if (target && ids.has(target)) edges.push({ id: `${source}:${handle}`, source, target, handle, implicit });
  };
  nodes.forEach((node, i) => {
    if (!TERMINAL_TYPES.has(node.type)) {
      const f = followingNode(nodes, i);
      if (f && !(f.implicit && alwaysLeaves(node))) add(node.id, f.id, 'next', f.implicit);
    }
    switch (node.type) {
      case 'jump':
        add(node.id, str(node.goto), 'goto');
        break;
      case 'branch':
        for (const c of list(node.cases)) add(node.id, str(c.goto), `case:${String(c.id)}`);
        add(node.id, str(node.else), 'else');
        break;
      case 'choice':
        for (const o of list(node.options)) add(node.id, str(o.goto), `option:${String(o.id)}`);
        break;
      case 'interact': {
        for (const h of list(node.hotspots)) add(node.id, str(h.goto), `hotspot:${String(h.id)}`);
        const exit = node.exit as Json | undefined;
        add(node.id, str(exit?.goto), 'exit');
        break;
      }
      case 'effects':
        add(node.id, str(node.on_fail), 'on_fail');
        break;
      case 'plugin': {
        const outcomes = ((node.on_result as Json | undefined)?.outcomes ?? {}) as Record<string, unknown>;
        for (const [name, target] of Object.entries(outcomes)) add(node.id, str(target), `outcome:${name}`);
        add(node.id, str(node.on_error), 'on_error');
        break;
      }
    }
  });
  return edges;
}

/** Caminho do JSON (relativo ao nó) onde a alça grava o destino; `null` para `next` em jump/end (sem saída). */
export function handlePath(node: SceneNode, handle: Handle): string | null {
  if (handle === 'next') return TERMINAL_TYPES.has(node.type) ? null : '/next';
  if (handle === 'goto' || handle === 'else' || handle === 'on_fail' || handle === 'on_error') return `/${handle}`;
  if (handle === 'exit') return '/exit/goto';
  const [kind, id = ''] = [handle.slice(0, handle.indexOf(':')), handle.slice(handle.indexOf(':') + 1)];
  if (kind === 'case') return `/cases/@${id}/goto`;
  if (kind === 'option') return `/options/@${id}/goto`;
  if (kind === 'hotspot') return `/hotspots/@${id}/goto`;
  if (kind === 'outcome') return `/on_result/outcomes/${id.replace(/~/g, '~0').replace(/\//g, '~1')}`;
  return null;
}

/** Alças que o nó oferece no grafo, na ordem em que aparecem no cartão, com o rótulo de cada uma. */
export function nodeHandles(node: SceneNode, tr?: (key: string, params?: Record<string, string | number>) => string, declared?: (node: SceneNode) => { outcomes: string[]; labels: Record<string, string> } | undefined): { handle: Handle; label: string }[] {
  const out: { handle: Handle; label: string }[] = [];
  const text = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback);
  const named = (h: string, fallback: string): string => (tr ? tr(`studio/scene/handle/${h}`) : fallback);
  switch (node.type) {
    case 'jump':
      return [{ handle: 'goto', label: named('goto', '→') }];
    case 'end':
      return [];
    case 'branch':
      list(node.cases).forEach((c, i) => out.push({ handle: `case:${String(c.id)}`, label: tr ? tr('studio/scene/handle/case', { n: i + 1 }) : `${i + 1}` }));
      out.push({ handle: 'else', label: named('else', 'else') });
      break;
    case 'choice':
      for (const o of list(node.options)) out.push({ handle: `option:${String(o.id)}`, label: text(o.text, '…') });
      break;
    case 'interact':
      for (const h of list(node.hotspots)) out.push({ handle: `hotspot:${String(h.id)}`, label: text(h.label, '…') });
      out.push({ handle: 'exit', label: named('exit', 'exit') });
      break;
    case 'effects':
      out.push({ handle: 'on_fail', label: named('on_fail', 'on_fail') });
      break;
    case 'plugin':
      {
        // Desfechos que o manifesto declara aparecem mesmo sem destino ainda (dá para puxar a ligação), com o rótulo do autor.
        const info = declared?.(node);
        const names = [...new Set([...(info?.outcomes ?? []), ...Object.keys(((node.on_result as Json | undefined)?.outcomes ?? {}) as Record<string, unknown>)])];
        for (const name of names) out.push({ handle: `outcome:${name}`, label: info?.labels[name] ?? name });
      }
      out.push({ handle: 'on_error', label: named('on_error', 'on_error') });
      break;
  }
  return [{ handle: 'next', label: named('next', 'next') }, ...out];
}

/**
 * Posição de cada nó no grafo: a de `editor.x/y` quando existe; senão uma grade por profundidade
 * (largura primeiro a partir do nó inicial; órfãos ao final).
 */
export function layoutNodes(nodes: readonly SceneNode[], start?: string): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const edges = sceneEdges(nodes);
  const depth = new Map<string, number>();
  const queue = [start && nodes.some((n) => n.id === start) ? start : nodes[0]?.id].filter((v): v is string => !!v);
  if (queue[0]) depth.set(queue[0], 0);
  const walk = (): void => {
    while (queue.length) {
      const id = queue.shift() as string;
      for (const e of edges) if (e.source === id && !depth.has(e.target)) {
        depth.set(e.target, (depth.get(id) as number) + 1);
        queue.push(e.target);
      }
    }
  };
  walk();
  for (const n of nodes) if (!depth.has(n.id)) {
    depth.set(n.id, 0);
    queue.push(n.id);
    walk();
  }
  const rows = new Map<number, number>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    const ed = n.editor as Json | undefined;
    out.set(n.id, typeof ed?.x === 'number' && typeof ed?.y === 'number' ? { x: ed.x, y: ed.y } : { x: d * 300, y: row * 160 });
  }
  return out;
}
