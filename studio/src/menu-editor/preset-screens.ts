import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { Command, LogicalDocument } from '../document';
import { VNError } from '../document';
import { lab } from '../document/label';
import { hasGallery } from '../gallery/model';
import { walkElements, type Json } from './model';
import { presetText } from './runtime-text';

/**
 * Telas que vêm com o jogo (preset `classic`, UI Spec §2.1): existem mesmo sem arquivo no projeto. Aqui elas aparecem
 * como o jogo as mostra, com os textos no idioma do projeto, prontas para o autor personalizar.
 */
const FILES = import.meta.glob<Json>('../../../docs/specs/presets/classic/ui/*.json', { eager: true, import: 'default' });
const PRESET = new Map(Object.values(FILES).map((s) => [String(s.id), s]));
/** Na ordem em que o jogador encontra as telas. */
export const PRESET_IDS = ['title', 'pause', 'save', 'load', 'settings', 'gallery', 'credits', 'hud', 'backlog', 'minigames'];

export const isPresetScreen = (id: string): boolean => PRESET.has(id);
/** Lugar na lista: as telas do jogo primeiro, na ordem em que o jogador as encontra. */
export const screenRank = (id: string): number => (PRESET_IDS.includes(id) ? PRESET_IDS.indexOf(id) : PRESET_IDS.length);

type Manifests = ReadonlyMap<string, PluginManifest>;

/** A tela do preset com os textos no idioma do projeto; `null` se o jogo não a tem. */
export function presetScreen(doc: LogicalDocument, id: string, manifests?: Manifests): Json | null {
  const source = PRESET.get(id);
  if (!source || (id === 'gallery' && !hasGallery(doc))) return null;
  const screen: Json = structuredClone(source);
  delete screen.$schema;
  if (id === 'minigames' && !addGames(screen, doc, manifests)) return null;
  // sem galeria, o jogo esconde o botão dela; numa cópia do autor ele só daria o aviso U014
  if (!hasGallery(doc)) screen.elements = withoutGallery((screen.elements ?? []) as Json[]);
  const locale = String(doc.project.default_locale ?? 'en');
  walkElements(screen, ({ element: e }) => {
    const key = `ui/${id}/${String(e.id)}`;
    const main = 'text' in e ? 'text' : 'label' in e ? 'label' : null;
    if (main) e[main] = e[main] === '$project.title' ? String(doc.project.title ?? '') : (presetText(locale, key) ?? e[main]);
    if ('tooltip' in e) e.tooltip = presetText(locale, `${key}/tooltip`) ?? e.tooltip;
  });
  return screen;
}

const opensGallery = (e: Json): boolean => ((e.actions ?? []) as Json[]).some((a) => a.do === 'open_screen' && a.screen === 'gallery');
const withoutGallery = (list: Json[]): Json[] => list.filter((e) => !opensGallery(e)).map((e) => (Array.isArray(e.children) ? { ...e, children: withoutGallery(e.children as Json[]) } : e));

/** Os botões que o compilador põe em "Minijogos" (`compile_bundle.py`): uma atividade livre por botão e os recordes do primeiro plugin. */
function addGames(screen: Json, doc: LogicalDocument, manifests?: Manifests): boolean {
  const games = [...(manifests ?? [])]
    .filter(([id]) => id in doc.plugins)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([, m]) => (m.activities ?? []).filter((a) => 'free_play' in a).map((a) => ({ m, a })));
  const list = (screen.elements as Json[]).find((e) => e.id === 'games');
  if (!games.length || !list) return false;
  list.children = [
    ...games.map(({ m, a }) => ({ id: `btn_${m.namespace}_${a.id}`, type: 'button', text: a.name, actions: [{ do: 'play_activity', activity: `${m.namespace}.${a.id}` }] })),
    ...(games[0]!.m.records ?? []).map((r) => ({ id: `rec_${games[0]!.m.namespace}_${r.id}`, type: 'records_list', board: `${games[0]!.m.namespace}.${r.id}`, max_items: 5 })),
  ];
  return true;
}

/** Põe no projeto uma cópia da tela do jogo: a partir daí ela é do autor. */
export const customizeScreen: Command<{ screen: Json }> = {
  id: 'menu.screen.customize',
  label: (a) => lab('m_screen_customize', { id: String(a.screen.id) }),
  build(doc, { screen }) {
    const id = String(screen.id);
    if (doc.ui[id]) throw new VNError('VALIDATION_FAILED', 'Esta tela já é do projeto.');
    return [{ op: 'add', path: `/ui/${id}`, value: structuredClone(screen) as never }];
  },
};
