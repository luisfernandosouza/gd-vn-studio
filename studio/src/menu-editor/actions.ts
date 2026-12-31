import type { LogicalDocument } from '../document';
import { t } from '../i18n';
import { hasGallery } from '../gallery/model';
import { PRESET_IDS } from './preset-screens';
import { elementsOf, screensOf, setsOf, type Json } from './model';

/**
 * Construtor de ações em frases (UI Spec §9): "Ao clicar: abrir Configurações", "Ao passar o mouse:
 * trocar lâmpada para acesa". Cada tipo de ação (`do`) tem uma frase, os parâmetros que pede e onde vale (§4).
 */
export type ParamKind = 'screen' | 'target' | 'asset' | 'setting' | 'text' | 'boolean' | 'integer' | 'state' | 'states' | 'value' | 'animation' | 'event' | 'url';

export interface ParamSpec {
  name: string;
  readonly label: string;
  kind: ParamKind;
  optional?: boolean;
}

export interface ActionSpec {
  do: string;
  /** Texto do menu de ações. */
  readonly label: string;
  params: ParamSpec[];
  /** Vale num hotspot de cenário (só ações cosméticas, §5.1). */
  cosmetic?: boolean;
  /** Frase pronta: "abrir {screen}". */
  phrase: (a: Json, names: NameLookup) => string;
}

export type NameLookup = (kind: ParamKind, value: unknown) => string;

const q = (v: unknown, names: NameLookup, kind: ParamKind): string => names(kind, v);

export const SETTINGS = ['volume.master', 'volume.music', 'volume.ambient', 'volume.sfx', 'volume.voice', 'display_mode', 'resolution', 'vsync', 'fps_limit_vn', 'fps_limit_activity', 'text_speed', 'auto_delay', 'skip_unread', 'locale', 'text_scale', 'reduce_motion', 'subtitles', 'high_contrast', 'show_hotspots', 'content_filter'] as const;

const T = (key: string, params?: Record<string, string | number>): string => t(`studio/menu/${key}`, params);

/** Parâmetro com rótulo no idioma da interface (lido a cada uso). */
const param = (name: string, kind: ParamKind, optional?: boolean): ParamSpec => ({
  name,
  kind,
  optional,
  get label() {
    return T(`par_${name}`);
  },
});

const spec = (name: string, params: ParamSpec[], phrase: ActionSpec['phrase'], cosmetic?: boolean): ActionSpec => ({
  do: name,
  params,
  cosmetic,
  phrase,
  get label() {
    return T(`act_${name}`);
  },
});
const simple = (name: string): ActionSpec => spec(name, [], () => T(`ph_${name}`));
const targetPhrase = (name: string): ActionSpec['phrase'] => (a, n) => T(`ph_${name}`, { target: q(a.target, n, 'target') });

const SPECS: ActionSpec[] = [
  simple('new_game'),
  simple('continue'),
  spec('open_screen', [param('screen', 'screen')], (a, n) => T('ph_open_screen', { screen: q(a.screen, n, 'screen') })),
  simple('close_screen'),
  simple('back'),
  spec('return_to_title', [param('confirm', 'boolean', true)], (a) => T(a.confirm === false ? 'ph_return_to_title_noconfirm' : 'ph_return_to_title')),
  spec('quit', [param('confirm', 'boolean', true)], (a) => T(a.confirm === false ? 'ph_quit_noconfirm' : 'ph_quit')),
  spec('save', [param('slot', 'integer', true)], (a) => (a.slot ? T('ph_save_slot', { slot: String(a.slot) }) : T('ph_save'))),
  spec('load', [param('slot', 'integer', true)], (a) => (a.slot ? T('ph_load_slot', { slot: String(a.slot) }) : T('ph_load'))),
  simple('quick_save'),
  simple('quick_load'),
  simple('toggle_auto'),
  simple('toggle_skip'),
  simple('hide_textbox'),
  simple('open_backlog'),
  spec('set_setting', [param('setting', 'setting'), param('value', 'value')], (a) => T('ph_set_setting', { setting: String(a.setting), value: JSON.stringify(a.value) })),
  spec('play_sfx', [param('asset', 'asset')], (a) => T('ph_play_sfx', { asset: String(a.asset) }), true),
  spec('set_state', [param('target', 'target'), param('state', 'state')], (a, n) => T('ph_set_state', { target: q(a.target, n, 'target'), state: String(a.state) }), true),
  spec('toggle_state', [param('target', 'target'), param('states', 'states')], (a, n) => T('ph_toggle_state', { target: q(a.target, n, 'target'), states: ((a.states ?? []) as string[]).join(` ${T('and')} `) }), true),
  spec('play_animation', [param('target', 'target'), param('animation', 'animation')], (a, n) => T('ph_play_animation', { target: q(a.target, n, 'target'), kind: String((a.animation as Json | undefined)?.kind ?? '?') }), true),
  spec('show', [param('target', 'target')], targetPhrase('show'), true),
  spec('hide', [param('target', 'target')], targetPhrase('hide'), true),
  spec('toggle_visible', [param('target', 'target')], targetPhrase('toggle_visible'), true),
  spec('emit', [param('event', 'event')], (a) => T('ph_emit', { event: String(a.event) })),
  spec('open_url', [param('url', 'url')], (a) => T('ph_open_url', { url: String(a.url) })),
  spec('play_activity', [param('activity', 'text')], (a) => T('ph_play_activity', { activity: String(a.activity) })),
  simple('skip_activity'),
  simple('reset_profile'),
  spec('effects', [], (a) => T('ph_effects', { count: ((a.effects ?? []) as unknown[]).length })),
  spec('confirm', [param('text', 'text')], (a) => T('ph_confirm', { text: String(a.text) })),
];

export const ACTION_SPECS: readonly ActionSpec[] = SPECS;
export const specOf = (name: string): ActionSpec | undefined => SPECS.find((s) => s.do === name);

/** Cada lista de ações tem o gatilho dito em palavras. */
export const TRIGGER_LABEL: Record<string, string> = new Proxy({} as Record<string, string>, {
  get: (_t, key) => {
    const list = typeof key === 'string' ? (key === 'on_press' ? 'actions' : key) : '';
    return ['actions', 'on_hover', 'on_open', 'on_close', 'back', 'on_release'].includes(list) ? T(`trg_${list}`) : undefined;
  },
});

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
    if (kind === 'target') return s.startsWith('set:') ? T('ph_name_layer', { id: s.slice(4) }) : s.startsWith('stage:') ? T('ph_name_object', { id: s.slice(6) }) : s ? s : T('ph_no_target');
    if (kind === 'screen') return s ? T('ph_name_screen', { id: s }) : T('ph_no_screen');
    return s;
  };
}

/** A frase inteira: "Ao clicar: abrir a tela “settings”" (+ "se …", "senão …"). */
export function describeAction(list: string, action: Json): string {
  const spec = specOf(String(action.do));
  const body = spec ? spec.phrase(action, nameLookup()) : T('ph_unknown', { do: String(action.do) });
  const cond = Array.isArray(action.if) && action.if.length ? T(action.if.length > 1 ? 'ph_cond_many' : 'ph_cond_one', { count: action.if.length }) : '';
  return `${TRIGGER_LABEL[list] ?? list}: ${body}${cond}`;
}

/** Alvos que a lista de uma tela pode citar: elementos da tela e camadas/hotspots do cenário de fundo. */
export function targetsOf(doc: LogicalDocument, screen: Json | null, setId?: string): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  if (screen) for (const e of elementsOf(screen)) out.push({ value: String(e.id), label: `${String(e.id)} (${String(e.type)})` });
  const set = setId ? setsOf(doc).find((s) => s.id === setId) : screen?.set ? doc.sets[String(screen.set)] : undefined;
  if (set) {
    for (const l of (set.layers ?? []) as Json[]) out.push({ value: setId ? String(l.id) : `set:${String(l.id)}`, label: T('ph_layer_label', { id: String(l.id) }) });
  }
  return out;
}

/** Telas que um botão pode abrir: as do projeto e as que vêm com o jogo. */
export const screenIds = (doc: LogicalDocument): string[] => [...new Set([...screensOf(doc).map((s) => String(s.id)), ...PRESET_IDS.filter((id) => (id !== 'gallery' || hasGallery(doc)) && id !== 'minigames')])];
