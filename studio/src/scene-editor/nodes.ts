/**
 * Tipos de nó do roteiro (Data Model §8.2) e o que o editor de cenas precisa saber de cada um: o nó
 * novo com os campos obrigatórios, onde ele pode apontar para outros nós e o resumo de uma linha.
 * O corpo da cena continua sendo a lista plana de nós; nada aqui cria um formato próprio do Studio.
 */
export type Json = Record<string, unknown>;

export interface SceneNode extends Json {
  id: string;
  type: string;
  next?: string;
}

export const NODE_TYPES = ['line', 'choice', 'effects', 'branch', 'jump', 'background', 'interact', 'show', 'hide', 'audio', 'wait', 'emit', 'plugin', 'end'] as const;
export type NodeType = (typeof NODE_TYPES)[number];

/** Tipos que terminam o fluxo sequencial: o nó seguinte do array não é alcançado a partir deles. */
export const TERMINAL_TYPES: ReadonlySet<string> = new Set(['jump', 'end']);

/** Nó novo do tipo pedido, só com o que o schema exige (scene.schema.json). */
export function createNode(type: NodeType, id: string, born?: { itemId: string; target: string }): SceneNode {
  // Escolha, Desvio e Interação exigem ao menos um item no schema (minItems 1): quem passa `born` recebe o nó já válido (F3.6).
  if (born && type === 'choice') return { id, type, options: [{ id: born.itemId, text: '' }] };
  if (born && type === 'branch') return { id, type, cases: [{ id: born.itemId, conditions: [], goto: born.target }] };
  if (born && type === 'interact') return { id, type, hotspots: [{ id: born.itemId, area: { rect: [0.4, 0.4, 0.2, 0.2] } }] };
  switch (type) {
    case 'line':
      return { id, type, text: '' };
    case 'choice':
      return { id, type, options: [] };
    case 'effects':
      return { id, type, effects: [] };
    case 'branch':
      return { id, type, cases: [] };
    case 'jump':
      return { id, type, goto: '' };
    case 'background':
      return { id, type, asset: '' };
    case 'interact':
      return { id, type, hotspots: [] };
    case 'show':
      return { id, type, character: '' };
    case 'hide':
      return { id, type, character: '*' };
    case 'audio':
      return { id, type, action: 'play', channel: 'music', asset: '' };
    case 'wait':
      return { id, type, seconds: 1 };
    case 'emit':
      return { id, type, event: 'story.' };
    case 'plugin':
      return { id, type, activity: '' };
    case 'end':
      return { id, type };
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? JSON.stringify(v) : '');

/** Textos traduzidos que o resumo usa (valor cru nunca aparece quando o chamador passa isto, F3.3). */
export interface SummaryText {
  t: (key: string, params?: Record<string, string | number>) => string;
  sceneTitle: (id: string) => string;
  /** Nome da atividade de plugin (`fishing.fishing_game` vira "Pesca"). */
  activityName?: (id: string) => string;
  /** Nome curto de um passo ("3. Fala"), para "Ir para …" do Salto. */
  stepName?: (id: string) => string;
}

/** Resumo de uma linha do nó, para a lista do roteiro e para o cartão do grafo. */
export function summarizeNode(node: SceneNode, characterName: (id: string) => string = (id) => id, tr?: SummaryText): string {
  const enumText = (field: string, value: unknown): string => (tr && typeof value === 'string' ? tr.t(`studio/scene/enum/${field}/${value}`) : text(value));
  switch (node.type) {
    case 'line': {
      const who = typeof node.speaker === 'string' && node.speaker ? `${characterName(node.speaker)}: ` : '';
      return who + text(node.text);
    }
    case 'choice':
    case 'interact': {
      const prompt = text(node.prompt);
      if (!tr) return prompt;
      const key = node.type === 'choice' ? 'options' : 'hotspots';
      const count = Array.isArray(node[key]) ? (node[key] as unknown[]).length : 0;
      return [prompt, tr.t(`studio/scene/summary/${key}`, { count })].filter(Boolean).join(' · ');
    }
    case 'branch': {
      if (!tr) return '';
      const count = Array.isArray(node.cases) ? node.cases.length : 0;
      return tr.t('studio/scene/summary/cases', { count });
    }
    case 'effects': {
      if (!tr) return '';
      const count = Array.isArray(node.effects) ? node.effects.length : 0;
      return tr.t('studio/scene/summary/effects', { count });
    }
    case 'jump': {
      if (!tr) return '';
      const to = text(node.goto);
      return to ? tr.t('studio/scene/summary/jump', { target: tr.stepName ? tr.stepName(to) : to }) : '';
    }
    case 'background':
      return text(node.asset ?? node.set);
    case 'show':
    case 'hide':
      return node.character === '*' ? (tr ? tr.t('studio/scene/summary/all_characters') : '*') : characterName(text(node.character));
    case 'audio':
      return `${enumText('action', node.action)} · ${enumText('channel', node.channel)}${node.asset ? ` · ${text(node.asset)}` : ''}`;
    case 'wait':
      return `${text(node.seconds)} s`;
    case 'emit':
      return text(node.event);
    case 'plugin':
      return tr?.activityName?.(text(node.activity)) ?? text(node.activity);
    case 'end': {
      const then = node.then;
      const scene = then && typeof then === 'object' ? text((then as Json).scene) : null;
      if (!tr) return scene !== null ? 'scene' : text(then ?? 'schedule');
      if (scene !== null) return scene ? tr.t('studio/scene/summary/then_scene', { scene: tr.sceneTitle(scene) }) : '';
      const kind = typeof then === 'string' && then ? then : 'schedule';
      return ['schedule', 'end_chapter', 'end_game'].includes(kind) ? tr.t(`studio/scene/summary/then_${kind}`) : kind;
    }
    default:
      return '';
  }
}
