import type { useT } from '../i18n';
import { editorOf } from './layers';
import { stripMarkup } from './measure';
import { elementIdBase, type Json } from './model';

type T = ReturnType<typeof useT>;

const SCREEN_NAMES = ['title', 'pause', 'save', 'load', 'settings', 'gallery', 'credits', 'hud', 'backlog', 'minigames'];
const LONGEST = 40;
const short = (s: string): string => {
  const line = stripMarkup(s).split('\n')[0]!.trim();
  return line.length > LONGEST ? `${line.slice(0, LONGEST - 1)}…` : line;
};
/** Último trecho do id de um asset, com espaços: `obj/lamp_off` vira `lamp off`. */
const assetName = (id: unknown): string => (typeof id === 'string' ? id.slice(id.lastIndexOf('/') + 1).replaceAll('_', ' ') : '');

/** Nome legível de um item: o que o autor deu, o texto dele, a imagem dele ou, na falta, o tipo. */
export function elementName(e: Json, t: T): string {
  const own = editorOf(e).name;
  if (own) return own;
  const said = [e.text, e.label, e.tooltip].map((v) => (typeof v === 'string' ? short(v) : '')).find(Boolean);
  if (said) return said;
  const image = assetName(e.asset ?? e.icon);
  if (image) return image;
  // `menu` diz mais que "Lista"; `group_2`, o id de fábrica, não diz nada
  const id = String(e.id);
  const factory = id.replace(/_\d+$/, '') === elementIdBase(String(e.type));
  return e.type === 'container' && !factory ? tidy(id) : t(`studio/menu/el_${String(e.type)}`) + (/_\d+$/.exec(id)?.[0].replace('_', ' ') ?? '');
}

/** Nome legível de uma tela: o que o autor deu, o papel dela no jogo ou o nome técnico com espaços. */
export function screenName(s: Json, t: T): string {
  const id = String(s.id);
  return editorOf(s).name ?? (SCREEN_NAMES.includes(id) ? t(`studio/menu/scr_${id}`) : tidy(id));
}
export const setName = (s: Json): string => editorOf(s).name ?? tidy(String(s.id));
const tidy = (id: string): string => {
  const words = id.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
