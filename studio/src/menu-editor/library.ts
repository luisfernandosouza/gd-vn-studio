import type { LogicalDocument } from '../document';
import type { useT } from '../i18n';
import { assetsOf } from '../assets/model';
import { slugify } from '../project-manager/ids';
import type { Measure } from './measure';
import { baseResolution, elementIdBase, newElement, setsOf, uniqueElementId, type ElementType, type Json } from './model';
import { setName } from './names';
import { SET_SCREEN, spotId, spotKey } from './set-target';

type T = ReturnType<typeof useT>;

/** Um item da biblioteca: um elemento novo para a tela, ou um fundo para ela. */
export interface LibraryItem {
  key: string;
  label: string;
  icon?: string;
  /** Asset mostrado como miniatura. */
  asset?: string;
  /** Texto a mais em que a busca procura. */
  words?: string;
  adds: { element: (screen: Json) => Json } | { background: { set?: string; image?: string } };
}
export interface LibraryCategory {
  id: string;
  label: string;
  items: LibraryItem[];
}

const IMAGES = ['image', 'sprite', 'background'];
/** Imagem nova maior que isto, em fração da tela, nasce reduzida para caber na vista. */
const BIG = 0.6;

const lastPart = (id: string): string => id.slice(id.lastIndexOf('/') + 1);

export function libraryOf(doc: LogicalDocument, screen: Json, measure: Measure, t: T): LibraryCategory[] {
  const inSet = screen.id === SET_SCREEN;
  const base = baseResolution(doc);
  const fit = (asset: string): { size: [number, number]; scale: number } | null => {
    const natural = measure.image(asset);
    if (!natural) return null;
    const scale = Math.min(1, (base[0] * BIG) / natural[0], (base[1] * BIG) / natural[1]);
    return { size: [Math.round(natural[0] * scale), Math.round(natural[1] * scale)], scale: Number(scale.toFixed(4)) };
  };
  const element = (type: ElementType, extra: Json = {}, key: string = type, icon: string = type): LibraryItem => ({ key, label: t(key === type ? `studio/menu/el_${key}` : `studio/menu/lib_${key}`), icon, adds: { element: (s) => newElement(type, uniqueElementId(s, elementIdBase(type)), extra) } });
  const picture = (asset: string): LibraryItem => ({
    key: `asset:${asset}`,
    label: lastPart(asset),
    asset,
    words: asset,
    adds: {
      element: (s) => {
        const id = uniqueElementId(s, slugify(lastPart(asset), 'img'));
        const fitted = fit(asset);
        const small = fitted && fitted.scale < 1 ? fitted : null;
        if (inSet) return { id, type: 'layer', asset, position: [0.5, 0.5], ...(small ? { scale: small.scale } : {}) };
        return newElement('image', id, { asset, ...(small ? { size: small.size } : {}) });
      },
    },
  });
  const assets = Object.entries(assetsOf(doc)).filter(([, a]) => IMAGES.includes(a.type));
  if (inSet) {
    const area: LibraryItem = { key: 'hotspot', label: t('studio/menu/el_hotspot'), icon: 'hotspot', adds: { element: (s) => ({ id: freeSpot(s), type: 'hotspot', area: { rect: [0.4, 0.4, 0.2, 0.2] }, highlight: 'glow', cursor: 'use' }) } };
    return [
      { id: 'images', label: t('studio/menu/cat_images'), items: assets.map(([id]) => picture(id)) },
      { id: 'areas', label: t('studio/menu/cat_areas'), items: [area] },
    ];
  }
  const { set, background } = { set: setsOf(doc), background: assets.filter(([, a]) => a.type === 'background') };
  return [
    { id: 'text', label: t('studio/menu/cat_text'), items: [element('button'), element('label')] },
    { id: 'images', label: t('studio/menu/cat_images'), items: [element('image'), element('hotspot'), ...assets.filter(([, a]) => a.type !== 'background').map(([id]) => picture(id))] },
    { id: 'lists', label: t('studio/menu/cat_lists'), items: [element('container', {}, 'column', 'container'), element('container', { layout: 'row' }, 'row', 'container'), element('container', { layout: 'grid', columns: 2 }, 'grid', 'slot_grid')] },
    { id: 'settings', label: t('studio/menu/cat_settings'), items: [element('slider'), element('toggle'), element('select')] },
    { id: 'game', label: t('studio/menu/cat_game'), items: (['slot_grid', 'gallery_grid', 'backlog_list', 'records_list', 'licenses_list'] as const).map((type) => element(type)) },
    {
      id: 'back',
      label: t('studio/menu/cat_back'),
      items: [
        ...set.map((s): LibraryItem => ({ key: `set:${String(s.id)}`, label: setName(s), words: String(s.id), asset: String((s.layers as Json[] | undefined)?.[0]?.asset ?? ''), adds: { background: { set: String(s.id) } } })),
        ...background.map(([id]): LibraryItem => ({ key: `back:${id}`, label: lastPart(id), words: id, asset: id, adds: { background: { image: id } } })),
      ],
    },
  ];
}

function freeSpot(screen: Json): string {
  const spots = ((screen.elements ?? []) as Json[]).filter((e) => e.type === 'hotspot').map((e) => ({ id: spotId(String(e.id)) }));
  return spotKey(uniqueElementId({ elements: spots }, 'hotspot'));
}

/** Busca sem acento nem maiúscula, no nome do item, no id do asset e no nome da categoria. */
export function searchLibrary(categories: LibraryCategory[], query: string): LibraryCategory[] {
  const plain = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return categories;
  return categories.map((c) => ({ ...c, items: c.items.filter((i) => words.every((w) => plain(`${i.label} ${i.words ?? ''} ${c.label}`).includes(w))) })).filter((c) => c.items.length);
}
