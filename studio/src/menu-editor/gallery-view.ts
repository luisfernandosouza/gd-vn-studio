import { activeSections, hasGallery, type GallerySection } from '../gallery/model';
import type { LogicalDocument } from '../document';

type Json = Record<string, unknown>;

/** O que a prévia sabe sobre a galeria: seções ligadas e se finge tudo desbloqueado (`simulate.gallery_unlock_all`). */
export interface GalleryView {
  sections: GallerySection[];
  unlockAll: boolean;
}

export const galleryViewOf = (doc: LogicalDocument, unlockAll: boolean): GalleryView => ({ sections: activeSections(doc), unlockAll });

/** Valor fingido de `sys.ui.*` da galeria; `undefined` para as variáveis que a prévia não conhece. */
function sysValue(variable: string, view: GalleryView): boolean | undefined {
  if (variable === 'sys.ui.has_gallery') return view.sections.length > 0;
  const m = /^sys\.ui\.gallery_(endings|images|music)$/.exec(variable);
  return m ? view.sections.includes(m[1] as GallerySection) : undefined;
}

/** Elemento escondido na prévia: `visible_if` da galeria que dá falso, ou grade de uma seção desligada. */
export function hiddenByGallery(el: Json, view: GalleryView): boolean {
  if (el.type === 'gallery_grid' && typeof el.source === 'string' && !view.sections.includes(el.source as GallerySection)) return true;
  for (const c of (Array.isArray(el.visible_if) ? el.visible_if : []) as Json[]) {
    const value = sysValue(String(c.variable ?? ''), view);
    if (value === undefined) continue;
    const want = c.value === undefined ? true : c.value;
    if (c.operator === 'not_equals' ? value === want : value !== want) return true;
  }
  return false;
}

/** A tela `gallery` só entra na lista quando a galeria está ligada (Req §11.1). */
export const isGalleryScreen = (screen: Json): boolean => screen.kind === 'gallery' || screen.id === 'gallery';
export const screenListed = (doc: LogicalDocument, screen: Json): boolean => !isGalleryScreen(screen) || hasGallery(doc);

export const hasGalleryGrid = (screen: Json): boolean => JSON.stringify(screen.elements ?? []).includes('"gallery_grid"');
