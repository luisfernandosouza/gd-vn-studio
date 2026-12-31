import type { LogicalDocument } from '../document';
import { t } from '../i18n';
import { stepNumbers } from '../scene-editor/flow';
import type { SceneNode } from '../scene-editor/nodes';
import { sceneTitle } from '../story/links';
import type { Problem } from './engine';

type Json = Record<string, unknown>;
const blank = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';

/** O que falta escolher num passo recém-criado, e as regras que apontariam o mesmo vazio com outras palavras. */
function missing(node: SceneNode): { what: string; codes: readonly string[] } | null {
  switch (node.type) {
    case 'background':
      return blank(node.asset) && blank(node.set) ? { what: 'background', codes: ['R004', 'U001'] } : null;
    case 'audio':
      return node.action === 'play' && blank(node.asset) ? { what: 'audio', codes: ['R004'] } : null;
    case 'show':
    case 'hide':
      return blank(node.character) ? { what: 'character', codes: ['R010'] } : null;
    case 'jump':
      return blank(node.goto) ? { what: 'jump', codes: ['R009'] } : null;
    case 'emit':
      return blank(node.event) || node.event === 'story.' ? { what: 'event', codes: ['W015', 'R020'] } : null;
    case 'plugin':
      return blank(node.activity) ? { what: 'activity', codes: ['P002'] } : null;
    default:
      return null;
  }
}

const nodesOf = (doc: LogicalDocument, sceneId: string): SceneNode[] => ((doc.scenes[sceneId] as Json | undefined)?.nodes ?? []) as SceneNode[];

/**
 * Um passo sem o essencial (cenário sem imagem, salto sem destino) dava dois erros técnicos: o de formato, que só cita
 * `nodes/3`, e o da regra que não achou o valor vazio. Viram um só, que diz o que escolher e leva ao passo. O erro de
 * formato que sobra também passa a dizer qual é o passo.
 */
export function tidyStepProblems(problems: readonly Problem[], doc: LogicalDocument): Problem[] {
  const out: Problem[] = [];
  const merged = new Map<string, Problem>();
  for (const p of problems) {
    const { target } = p;
    if (target.kind !== 'scene' || target.part) {
      out.push(p);
      continue;
    }
    const nodes = nodesOf(doc, target.sceneId);
    const index = p.code === 'S000' ? /(?:^|[\s:])nodes\/(\d+)(?=[/:\s]|$)/.exec(p.detail)?.[1] : undefined;
    // R009 cita só a cena: o passo sem destino é o salto vazio dela
    const node =
      index !== undefined ? nodes[Number(index)]
      : target.nodeId ? nodes.find((n) => n.id === target.nodeId)
      : p.code === 'R009' && /destino ''/.test(p.detail) ? nodes.find((n) => n.type === 'jump' && blank(n.goto))
      : undefined;
    if (!node) {
      out.push(p);
      continue;
    }
    const params = { n: stepNumbers(nodes, (doc.scenes[target.sceneId] as Json).start as string | undefined).get(node.id) ?? 0, scene: sceneTitle(doc, target.sceneId) };
    const gap = missing(node);
    const at = { target: { ...target, nodeId: node.id }, place: t('studio/story/place_step', params) };
    if (gap && (p.code === 'S000' || gap.codes.includes(p.code))) {
      const key = `incomplete|${target.sceneId}|${node.id}`;
      const known = merged.get(key);
      if (known) known.detail += `\n${p.detail}`;
      else {
        const one: Problem = { ...p, ...at, key, code: 'S000', severity: 'error', message: t('studio/story/incomplete', { ...params, what: t(`studio/story/missing_${gap.what}`) }) };
        merged.set(key, one);
        out.push(one);
      }
    } else out.push(p.code === 'S000' ? { ...p, ...at, message: t('studio/story/bad_step', params) } : p);
  }
  return out;
}

/** W030: fala sem texto ou opção sem texto. O jogo toca do mesmo jeito, com a caixa ou o botão em branco. */
export function checkEmptyTexts(doc: LogicalDocument): Problem[] {
  const out: Problem[] = [];
  for (const sceneId of Object.keys(doc.scenes)) {
    const nodes = nodesOf(doc, sceneId);
    for (const node of nodes) {
      const options = node.type === 'choice' && Array.isArray(node.options) ? (node.options as Json[]).filter((o) => blank(o.text)).length : 0;
      if (options === 0 && !(node.type === 'line' && blank(node.text))) continue;
      const params = { n: stepNumbers(nodes, (doc.scenes[sceneId] as Json).start as string | undefined).get(node.id) ?? 0, scene: sceneTitle(doc, sceneId) };
      const where = `scenes/${sceneId}#${node.id}`;
      const message = t(node.type === 'line' ? 'studio/story/w030_line' : 'studio/story/w030_option', params);
      out.push({ key: `W030|${where}`, severity: 'warning', code: 'W030', message, place: t('studio/story/place_step', params), detail: `W030 ${where}: texto vazio`, target: { kind: 'scene', sceneId, nodeId: node.id }, where });
    }
  }
  return out;
}
