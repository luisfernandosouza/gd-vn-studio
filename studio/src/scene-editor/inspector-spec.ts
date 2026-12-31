import type { NodeType } from './nodes';

/**
 * O que o inspetor mostra de cada tipo de nó (Data Model §8.2). Declarativo: o inspetor lê esta tabela,
 * então um campo novo do schema entra aqui e não em código de interface. Condições e efeitos viram
 * frases (Condition Editor, M6-06); só o que não tem editor próprio ainda aparece como JSON.
 */
export type FieldKind = 'text' | 'textarea' | 'number' | 'bool' | 'enum' | 'character' | 'asset' | 'set' | 'expression' | 'ending' | 'event' | 'cursor' | 'activity' | 'variable' | 'node' | 'params' | 'json' | 'conditions' | 'effects' | 'onresult';

export type AudioChannel = 'music' | 'ambient' | 'sfx' | 'voice';

export interface FieldSpec {
  /** Caminho dentro do nó (ou do item da lista), ex.: `/text`, `/transition/kind`. */
  path: string;
  kind: FieldKind;
  /** Apagar o campo (vazio) o remove do JSON em vez de gravar `""`. */
  optional?: boolean;
  options?: readonly string[];
  /**
   * Formato que o schema exige de um campo de texto (#286): `id` é um identificador legível (`Id`, minúsculas, dígitos e
   * `_`), `varref` é uma variável completa (`global.dinheiro`). O inspetor só grava o que o schema aceita.
   */
  format?: 'id' | 'varref';
  /** Para `asset`: que tipo de asset a lista oferece (imagem ou áudio). */
  assets?: 'image' | 'audio' | 'any';
  /** Para `asset` de áudio: o canal em que o som toca. A lista mostra primeiro os tipos próprios dele (W014). */
  channel?: AudioChannel;
  /** Para `expression`, o campo (no mesmo nó) com o personagem dono da expressão; para `asset` de áudio, o do canal. */
  owner?: string;
  /** Para `node`: também oferece outras cenas do capítulo (cria o "Fim da cena" que as pede). */
  scenes?: true;
  /** Tipo de variável aceito, para `record` (só informação). */
  min?: number;
  max?: number;
}

export interface ListSpec {
  key: 'options' | 'cases' | 'hotspots';
  fields: FieldSpec[];
}

export interface NodeSpec {
  fields: FieldSpec[];
  list?: ListSpec;
  /** Campos depois da lista. */
  after?: FieldSpec[];
}

const TRANSITION: FieldSpec[] = [
  { path: '/transition/kind', kind: 'enum', optional: true, options: ['none', 'fade', 'dissolve', 'slide_left', 'slide_right'] },
  { path: '/transition/duration', kind: 'number', optional: true, min: 0 },
];

export const NODE_SPECS: Record<NodeType, NodeSpec> = {
  line: {
    fields: [
      { path: '/speaker', kind: 'character', optional: true },
      { path: '/text', kind: 'textarea' },
      { path: '/expression', kind: 'expression', optional: true, owner: '/speaker' },
      { path: '/voice', kind: 'asset', optional: true, assets: 'audio', channel: 'voice' },
      { path: '/censored_text', kind: 'textarea', optional: true },
    ],
  },
  choice: {
    fields: [
      { path: '/prompt', kind: 'textarea', optional: true },
      { path: '/censored_prompt', kind: 'textarea', optional: true },
      { path: '/speaker', kind: 'character', optional: true },
      { path: '/record', kind: 'variable', optional: true },
    ],
    list: {
      key: 'options',
      fields: [
        { path: '/text', kind: 'text' },
        { path: '/censored_text', kind: 'text', optional: true },
        { path: '/value', kind: 'text', optional: true, format: 'id' },
        { path: '/goto', kind: 'node', optional: true, scenes: true },
        { path: '/visible_if', kind: 'conditions', optional: true },
        { path: '/enabled_if', kind: 'conditions', optional: true },
        { path: '/effects', kind: 'effects', optional: true },
      ],
    },
  },
  effects: { fields: [{ path: '/effects', kind: 'effects' }, { path: '/on_fail', kind: 'node', optional: true }] },
  branch: {
    fields: [],
    list: { key: 'cases', fields: [{ path: '/conditions', kind: 'conditions' }, { path: '/goto', kind: 'node', scenes: true }] },
    after: [{ path: '/else', kind: 'node', optional: true, scenes: true }],
  },
  jump: { fields: [{ path: '/goto', kind: 'node' }] },
  background: { fields: [...TRANSITION] },
  interact: {
    fields: [
      { path: '/prompt', kind: 'textarea', optional: true },
      { path: '/censored_prompt', kind: 'textarea', optional: true },
      { path: '/record', kind: 'variable', optional: true },
    ],
    list: {
      key: 'hotspots',
      fields: [
        { path: '/label', kind: 'text', optional: true },
        { path: '/censored_label', kind: 'text', optional: true },
        { path: '/value', kind: 'text', optional: true, format: 'id' },
        { path: '/area', kind: 'json' },
        { path: '/cursor', kind: 'cursor', optional: true },
        { path: '/once', kind: 'bool', optional: true },
        { path: '/goto', kind: 'node', optional: true, scenes: true },
        { path: '/visible_if', kind: 'conditions', optional: true },
        { path: '/enabled_if', kind: 'conditions', optional: true },
        { path: '/effects', kind: 'effects', optional: true },
      ],
    },
    after: [
      { path: '/exit/label', kind: 'text', optional: true },
      { path: '/exit/censored_label', kind: 'text', optional: true },
      { path: '/exit/goto', kind: 'node', optional: true, scenes: true },
    ],
  },
  show: {
    fields: [
      { path: '/character', kind: 'character' },
      { path: '/expression', kind: 'expression', optional: true, owner: '/character' },
      { path: '/position', kind: 'enum', optional: true, options: ['far_left', 'left', 'center', 'right', 'far_right'] },
      ...TRANSITION,
    ],
  },
  hide: { fields: [{ path: '/character', kind: 'character' }, ...TRANSITION] },
  audio: {
    fields: [
      { path: '/action', kind: 'enum', options: ['play', 'stop'] },
      { path: '/channel', kind: 'enum', options: ['music', 'ambient', 'sfx', 'voice'] },
      { path: '/asset', kind: 'asset', optional: true, assets: 'audio', owner: '/channel' },
      { path: '/loop', kind: 'bool', optional: true },
      { path: '/volume', kind: 'number', optional: true, min: 0, max: 1 },
      { path: '/fade', kind: 'number', optional: true, min: 0 },
      { path: '/caption', kind: 'text', optional: true },
      { path: '/censored_caption', kind: 'text', optional: true },
    ],
  },
  wait: { fields: [{ path: '/seconds', kind: 'number', min: 0 }, { path: '/skippable', kind: 'bool', optional: true }] },
  emit: { fields: [{ path: '/event', kind: 'event' }, { path: '/payload', kind: 'json', optional: true }] },
  plugin: {
    fields: [
      { path: '/activity', kind: 'activity' },
      { path: '/params', kind: 'params', optional: true },
      { path: '/on_result', kind: 'onresult', optional: true },
      { path: '/on_error', kind: 'node', optional: true },
    ],
  },
  end: {
    fields: [
      // `then` tem editor próprio (`EndThen` em NodeInspector.tsx): grava `{ scene }`, nunca o texto "scene" (F1.4).
      { path: '/ending', kind: 'ending', optional: true },
    ],
  },
};

/** Tipos que aceitam `censor` (R023): só passos de apresentação (Data Model §8.2). */
export const CENSORABLE: ReadonlySet<string> = new Set(['line', 'background', 'show', 'audio', 'wait']);

/** Campos de um passo de som que só valem ao tocar: parar um canal só tem canal e fade de saída (Data Model §8). */
export const PLAY_ONLY_FIELDS: readonly string[] = ['/asset', '/loop', '/volume', '/caption', '/censored_caption', '/censor'];

/** Os campos do tipo que valem para este passo. */
export function fieldsFor(node: { type: string } & Record<string, unknown>): FieldSpec[] {
  const fields = NODE_SPECS[node.type as NodeType]?.fields ?? [];
  return node.type === 'audio' && node.action === 'stop' ? fields.filter((f) => !PLAY_ONLY_FIELDS.includes(f.path)) : fields;
}
