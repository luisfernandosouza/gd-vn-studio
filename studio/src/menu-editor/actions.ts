import type { LogicalDocument } from '../document';
import { elementsOf, screensOf, setsOf, type Json } from './model';

/**
 * Construtor de ações em frases (UI Spec §9): "Ao clicar: abrir Configurações", "Ao passar o mouse:
 * trocar lâmpada para acesa". Cada tipo de ação (`do`) tem uma frase, os parâmetros que pede e onde vale (§4).
 */
export type ParamKind = 'screen' | 'target' | 'asset' | 'setting' | 'text' | 'boolean' | 'integer' | 'state' | 'states' | 'value' | 'animation' | 'event' | 'url';

export interface ParamSpec {
  name: string;
  label: string;
  kind: ParamKind;
  optional?: boolean;
}

export interface ActionSpec {
  do: string;
  /** Texto do menu de ações. */
  label: string;
  params: ParamSpec[];
  /** Vale num hotspot de cenário (só ações cosméticas, §5.1). */
  cosmetic?: boolean;
  /** Frase pronta: "abrir {screen}". */
  phrase: (a: Json, names: NameLookup) => string;
}

export type NameLookup = (kind: ParamKind, value: unknown) => string;

const q = (v: unknown, names: NameLookup, kind: ParamKind): string => names(kind, v);

export const SETTINGS = ['volume.master', 'volume.music', 'volume.ambient', 'volume.sfx', 'volume.voice', 'display_mode', 'resolution', 'vsync', 'fps_limit_vn', 'fps_limit_activity', 'text_speed', 'auto_delay', 'skip_unread', 'locale', 'text_scale', 'reduce_motion', 'subtitles', 'high_contrast', 'show_hotspots', 'content_filter'] as const;

const noParams = (label: string, phrase: string): ActionSpec => ({ do: '', label, params: [], phrase: () => phrase });

const SPECS: ActionSpec[] = [
  { ...noParams('Novo jogo', 'começar um novo jogo'), do: 'new_game' },
  { ...noParams('Continuar', 'continuar o último save'), do: 'continue' },
  { do: 'open_screen', label: 'Abrir tela', params: [{ name: 'screen', label: 'Tela', kind: 'screen' }], phrase: (a, n) => `abrir ${q(a.screen, n, 'screen')}` },
  { ...noParams('Fechar tela', 'fechar a tela'), do: 'close_screen' },
  { ...noParams('Voltar', 'voltar'), do: 'back' },
  { do: 'return_to_title', label: 'Voltar ao título', params: [{ name: 'confirm', label: 'Pedir confirmação', kind: 'boolean', optional: true }], phrase: (a) => (a.confirm === false ? 'voltar ao título sem confirmar' : 'voltar ao título') },
  { do: 'quit', label: 'Sair do jogo', params: [{ name: 'confirm', label: 'Pedir confirmação', kind: 'boolean', optional: true }], phrase: (a) => (a.confirm === false ? 'sair sem confirmar' : 'sair do jogo') },
  { do: 'save', label: 'Salvar', params: [{ name: 'slot', label: 'Slot (vazio = abre a tela)', kind: 'integer', optional: true }], phrase: (a) => (a.slot ? `salvar no slot ${String(a.slot)}` : 'abrir a tela de salvar') },
  { do: 'load', label: 'Carregar', params: [{ name: 'slot', label: 'Slot (vazio = abre a tela)', kind: 'integer', optional: true }], phrase: (a) => (a.slot ? `carregar o slot ${String(a.slot)}` : 'abrir a tela de carregar') },
  { ...noParams('Salvar rápido', 'salvar rápido'), do: 'quick_save' },
  { ...noParams('Carregar rápido', 'carregar o save rápido'), do: 'quick_load' },
  { ...noParams('Ligar/desligar automático', 'alternar o modo automático'), do: 'toggle_auto' },
  { ...noParams('Ligar/desligar avanço', 'alternar o avanço rápido'), do: 'toggle_skip' },
  { ...noParams('Esconder a caixa de texto', 'esconder a caixa de texto'), do: 'hide_textbox' },
  { ...noParams('Abrir histórico', 'abrir o histórico'), do: 'open_backlog' },
  { do: 'set_setting', label: 'Mudar configuração', params: [{ name: 'setting', label: 'Configuração', kind: 'setting' }, { name: 'value', label: 'Valor', kind: 'value' }], phrase: (a) => `definir ${String(a.setting)} como ${JSON.stringify(a.value)}` },
  { do: 'play_sfx', label: 'Tocar som', cosmetic: true, params: [{ name: 'asset', label: 'Som', kind: 'asset' }], phrase: (a) => `tocar o som ${String(a.asset)}` },
  { do: 'set_state', label: 'Trocar estado', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }, { name: 'state', label: 'Estado', kind: 'state' }], phrase: (a, n) => `trocar ${q(a.target, n, 'target')} para ${String(a.state)}` },
  { do: 'toggle_state', label: 'Alternar estados', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }, { name: 'states', label: 'Estados (separe por vírgula)', kind: 'states' }], phrase: (a, n) => `alternar ${q(a.target, n, 'target')} entre ${((a.states ?? []) as string[]).join(' e ')}` },
  { do: 'play_animation', label: 'Tocar animação', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }, { name: 'animation', label: 'Animação', kind: 'animation' }], phrase: (a, n) => `animar ${q(a.target, n, 'target')} (${String((a.animation as Json | undefined)?.kind ?? '?')})` },
  { do: 'show', label: 'Mostrar', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }], phrase: (a, n) => `mostrar ${q(a.target, n, 'target')}` },
  { do: 'hide', label: 'Esconder', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }], phrase: (a, n) => `esconder ${q(a.target, n, 'target')}` },
  { do: 'toggle_visible', label: 'Mostrar/esconder', cosmetic: true, params: [{ name: 'target', label: 'Alvo', kind: 'target' }], phrase: (a, n) => `alternar a visibilidade de ${q(a.target, n, 'target')}` },
  { do: 'emit', label: 'Emitir evento', params: [{ name: 'event', label: 'Evento (story.…)', kind: 'event' }], phrase: (a) => `emitir o evento ${String(a.event)}` },
  { do: 'open_url', label: 'Abrir endereço', params: [{ name: 'url', label: 'Endereço', kind: 'url' }], phrase: (a) => `abrir ${String(a.url)}` },
  { do: 'play_activity', label: 'Jogar minijogo', params: [{ name: 'activity', label: 'Atividade (plugin.atividade)', kind: 'text' }], phrase: (a) => `jogar o minijogo ${String(a.activity)}` },
  { ...noParams('Pular minijogo', 'pular o minijogo'), do: 'skip_activity' },
  { do: 'reset_profile', label: 'Apagar perfil', params: [], phrase: () => 'apagar o perfil (com confirmação)' },
  { do: 'effects', label: 'Aplicar efeitos', params: [], phrase: (a) => `aplicar ${((a.effects ?? []) as unknown[]).length} efeito(s)` },
  { do: 'confirm', label: 'Pedir confirmação', params: [{ name: 'text', label: 'Pergunta', kind: 'text' }], phrase: (a) => `perguntar “${String(a.text)}”` },
];

export const ACTION_SPECS: readonly ActionSpec[] = SPECS;
export const specOf = (name: string): ActionSpec | undefined => SPECS.find((s) => s.do === name);

/** Cada lista de ações tem o gatilho dito em palavras. */
export const TRIGGER_LABEL: Record<string, string> = {
  actions: 'Ao clicar',
  on_hover: 'Ao passar o mouse',
  on_open: 'Ao abrir a tela',
  on_close: 'Ao fechar a tela',
  back: 'Ao cancelar (Esc)',
  on_press: 'Ao clicar',
  on_release: 'Ao soltar',
};

/** Ação nova com os parâmetros obrigatórios já preenchidos com um valor válido. */
export function defaultAction(name: string, hint: { screen?: string; target?: string } = {}): Json {
  const a: Json = { do: name };
  switch (name) {
    case 'open_screen':
      a.screen = hint.screen ?? 'settings';
      break;
    case 'set_setting':
      a.setting = 'text_speed';
      a.value = 1;
      break;
    case 'play_sfx':
      a.asset = 'sfx/click';
      break;
    case 'set_state':
      a.target = hint.target ?? '';
      a.state = 'default';
      break;
    case 'toggle_state':
      a.target = hint.target ?? '';
      a.states = ['default', 'on'];
      break;
    case 'play_animation':
      a.target = hint.target ?? '';
      a.animation = { kind: 'pulse', duration: 0.4 };
      break;
    case 'show':
    case 'hide':
    case 'toggle_visible':
      a.target = hint.target ?? '';
      break;
    case 'emit':
      a.event = 'story.event';
      break;
    case 'open_url':
      a.url = 'https://';
      break;
    case 'play_activity':
      a.activity = '';
      break;
    case 'effects':
      a.effects = [];
      break;
    case 'confirm':
      a.text = 'Tem certeza?';
      a.then = [];
      break;
  }
  return a;
}

/** Nomes legíveis: tela pelo id, alvo `set:sky` como "camada sky". */
export function nameLookup(): NameLookup {
  return (kind, value) => {
    const s = String(value ?? '');
    if (kind === 'target') return s.startsWith('set:') ? `a camada ${s.slice(4)}` : s.startsWith('stage:') ? `o objeto ${s.slice(6)}` : s ? s : '(sem alvo)';
    if (kind === 'screen') return s ? `a tela “${s}”` : '(sem tela)';
    return s;
  };
}

/** A frase inteira: "Ao clicar: abrir a tela “settings”" (+ "se …", "senão …"). */
export function describeAction(list: string, action: Json): string {
  const spec = specOf(String(action.do));
  const body = spec ? spec.phrase(action, nameLookup()) : `fazer ${String(action.do)}`;
  const cond = Array.isArray(action.if) && action.if.length ? ` (se ${action.if.length} condição${action.if.length > 1 ? 'ões' : ''})` : '';
  return `${TRIGGER_LABEL[list] ?? list}: ${body}${cond}`;
}

/** Alvos que a lista de uma tela pode citar: elementos da tela e camadas/hotspots do cenário de fundo. */
export function targetsOf(doc: LogicalDocument, screen: Json | null, setId?: string): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  if (screen) for (const e of elementsOf(screen)) out.push({ value: String(e.id), label: `${String(e.id)} (${String(e.type)})` });
  const set = setId ? setsOf(doc).find((s) => s.id === setId) : screen?.set ? doc.sets[String(screen.set)] : undefined;
  if (set) {
    for (const l of (set.layers ?? []) as Json[]) out.push({ value: setId ? String(l.id) : `set:${String(l.id)}`, label: `camada ${String(l.id)}` });
  }
  return out;
}

export const screenIds = (doc: LogicalDocument): string[] => screensOf(doc).map((s) => String(s.id));
