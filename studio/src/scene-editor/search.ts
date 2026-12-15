import type { LogicalDocument } from '../document';
import type { Json, SceneNode } from './nodes';

export interface SearchHit {
  sceneId: string;
  sceneTitle: string;
  nodeId: string;
  /** Posição do passo na cena (1, 2, …). */
  step: number;
  /** Trecho em que o texto aparece. */
  snippet: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Textos que o autor escreve num passo: falas, perguntas, opções, rótulos, legendas e anotações (inclusive as versões censuradas). */
export function stepTexts(node: SceneNode): string[] {
  const out: string[] = [];
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v.trim() !== '') out.push(v);
  };
  for (const k of ['text', 'censored_text', 'prompt', 'censored_prompt', 'caption', 'censored_caption', 'note']) add(node[k]);
  for (const key of ['options', 'hotspots'] as const) {
    for (const item of Array.isArray(node[key]) ? (node[key] as Json[]) : []) for (const k of ['text', 'censored_text', 'label', 'censored_label']) add(item[k]);
  }
  return out;
}

/** Busca sem distinguir maiúsculas nem acentos, na cena (`sceneId`) ou no projeto inteiro (`sceneId` ausente). */
export function searchSteps(doc: LogicalDocument, query: string, sceneId?: string, limit = 100): SearchHit[] {
  const q = fold(query.trim());
  if (!q) return [];
  const hits: SearchHit[] = [];
  const scenes = Object.values(doc.scenes as Record<string, Json>).filter((s) => sceneId === undefined || s.id === sceneId);
  for (const scene of scenes) {
    const nodes = (scene.nodes ?? []) as SceneNode[];
    for (const [i, node] of nodes.entries()) {
      const text = stepTexts(node).find((t) => fold(t).includes(q));
      if (text === undefined) continue;
      const at = fold(text).indexOf(q);
      const from = Math.max(0, at - 20);
      hits.push({ sceneId: String(scene.id), sceneTitle: String(scene.title ?? scene.id), nodeId: node.id, step: i + 1, snippet: `${from > 0 ? '…' : ''}${text.slice(from, at + q.length + 40)}${at + q.length + 40 < text.length ? '…' : ''}` });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}
