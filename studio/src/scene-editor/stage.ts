import { sceneEdges } from './graph';
import type { Json, SceneNode } from './nodes';

export const STAGE_POSITIONS = ['far_left', 'left', 'center', 'right', 'far_right'] as const;
export type StagePosition = (typeof STAGE_POSITIONS)[number];

/** Centro horizontal de cada posição, como fração da largura do palco. */
export const POSITION_X: Record<StagePosition, number> = { far_left: 0.1, left: 0.3, center: 0.5, right: 0.7, far_right: 0.9 };

export interface StageActor {
  character: string;
  expression?: string;
  position: StagePosition;
}

export interface StageState {
  /** Assets do cenário, do fundo para a frente: o `asset` do passo `background` ou as camadas do `set`. */
  background: string[];
  actors: StageActor[];
}

const isPosition = (p: unknown): p is StagePosition => (STAGE_POSITIONS as readonly string[]).includes(p as string);

/**
 * O palco no fim de um passo (F5.5, #319): reconstituído de cenário e personagens que `background`, `show` e `hide` deixaram
 * no caminho até ele. O caminho volta pelas arestas da cena, escolhendo sempre a primeira entrada de cada passo (a mais antiga
 * no roteiro), então onde há ramos o palco mostrado é o do primeiro caminho, não o de todos.
 */
export function stageAt(nodes: readonly SceneNode[], nodeId: string, sets: Record<string, Json> = {}): StageState {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const firstIn = new Map<string, string>();
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  for (const e of sceneEdges(nodes)) {
    const cur = firstIn.get(e.target);
    if (e.source !== e.target && (cur === undefined || (order.get(e.source) ?? 0) < (order.get(cur) ?? 0))) firstIn.set(e.target, e.source);
  }
  const path: SceneNode[] = [];
  const seen = new Set<string>();
  for (let id: string | undefined = nodeId; id && !seen.has(id); id = firstIn.get(id)) {
    seen.add(id);
    const n = byId.get(id);
    if (n) path.unshift(n);
  }
  let background: string[] = [];
  let actors: StageActor[] = [];
  for (const n of path) {
    if (n.type === 'background') {
      if (typeof n.set === 'string' && n.set) {
        const layers = Array.isArray(sets[n.set]?.layers) ? (sets[n.set]!.layers as Json[]) : [];
        background = layers.map((l) => String(l.asset ?? '')).filter(Boolean);
      } else background = typeof n.asset === 'string' && n.asset ? [n.asset] : [];
    } else if (n.type === 'show' && typeof n.character === 'string' && n.character) {
      const prev = actors.find((a) => a.character === n.character);
      const next: StageActor = {
        character: n.character,
        ...(typeof n.expression === 'string' && n.expression ? { expression: n.expression } : prev?.expression ? { expression: prev.expression } : {}),
        position: isPosition(n.position) ? n.position : (prev?.position ?? 'center'),
      };
      actors = prev ? actors.map((a) => (a === prev ? next : a)) : [...actors, next];
    } else if (n.type === 'hide' && typeof n.character === 'string') {
      actors = n.character === '*' ? [] : actors.filter((a) => a.character !== n.character);
    }
  }
  return { background, actors };
}

/** Retângulo `[x, y, largura, altura]` (frações do palco) entre dois pontos de um arrasto, já dentro de [0, 1]. */
export function rectFromDrag(a: { x: number; y: number }, b: { x: number; y: number }): [number, number, number, number] {
  const c = (v: number): number => Math.min(1, Math.max(0, v));
  const x1 = c(Math.min(a.x, b.x));
  const y1 = c(Math.min(a.y, b.y));
  const x2 = c(Math.max(a.x, b.x));
  const y2 = c(Math.max(a.y, b.y));
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  return [r(x1), r(y1), r(x2 - x1), r(y2 - y1)];
}

/** Proporção do palco: a de `project.json → settings.resolution` (as áreas são frações da tela do jogo); 16:9 quando falta ou não vale. */
export function stageAspect(project: unknown): number {
  const r = ((project as { settings?: { resolution?: unknown } } | null)?.settings?.resolution ?? null) as unknown;
  if (Array.isArray(r) && r.length === 2 && r.every((n) => typeof n === 'number' && n > 0 && Number.isFinite(n))) return (r[0] as number) / (r[1] as number);
  return 16 / 9;
}
