import { stepNumbers } from './flow';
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

/** Tira só as marcas latinas (U+0300–036F) e recompõe o resto: `é` e `e`+´ viram `e`, mas `が` continua `が` e `か` não o encontra. */
const foldCluster = (c: string): string => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
const fold = (s: string): string => [...s.matchAll(/\P{M}\p{M}*|\p{M}+/gu)].map((m) => foldCluster(m[0])).join('');

/** Texto sem acento e sem caixa, com a posição de cada trecho dele no texto original (o tamanho muda com a normalização). */
function foldWithMap(s: string): { folded: string; start: number[]; end: number[] } {
  let folded = '';
  const start: number[] = [];
  const end: number[] = [];
  for (const m of s.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const f = foldCluster(m[0]);
    for (let i = 0; i < f.length; i++) {
      start.push(m.index);
      end.push(m.index + m[0].length);
    }
    folded += f;
  }
  return { folded, start, end };
}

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
    for (const node of nodes) {
      let found: { text: string; from: number; to: number } | undefined;
      for (const text of stepTexts(node)) {
        const { folded, start, end } = foldWithMap(text);
        const at = folded.indexOf(q);
        if (at >= 0) {
          found = { text, from: start[at]!, to: end[at + q.length - 1]! };
          break;
        }
      }
      if (!found) continue;
      const { text } = found;
      const from = Math.max(0, found.from - 20);
      const to = Math.min(text.length, found.to + 40);
      hits.push({ sceneId: String(scene.id), sceneTitle: String(scene.title ?? scene.id), nodeId: node.id, step: stepNumbers(nodes, scene.start as string | undefined).get(node.id) ?? 0, snippet: `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}` });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}
