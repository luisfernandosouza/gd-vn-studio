import type { Command, LogicalDocument, Operation } from '../document';
import { formatPointer } from '../document';
import { assetsOf, gallerySectionOf, setGallery, type AssetRecord } from '../assets/model';
import { lab } from '../document/label';

/**
 * Configuração da galeria (M7-03, Req §11.1, Data Model §10.5). A galeria é opcional: ligar grava
 * `project.json → gallery.sections`, desligar apaga o campo. Tudo vira JSON Patch, um passo de undo.
 */
export const GALLERY_SECTIONS = ['endings', 'images', 'music'] as const;
export type GallerySection = (typeof GALLERY_SECTIONS)[number];

export const SECTION_LABEL: Record<GallerySection, string> = { endings: 'Finais', images: 'Imagens', music: 'Músicas' };

type Json = Record<string, unknown>;

const PROJECT_GALLERY = formatPointer(['project', 'gallery']);

/** Seções ligadas, sempre na ordem finais, imagens, músicas. */
export function activeSections(doc: Pick<LogicalDocument, 'project'>): GallerySection[] {
  const list = ((doc.project as { gallery?: { sections?: unknown[] } }).gallery?.sections ?? []) as unknown[];
  return GALLERY_SECTIONS.filter((s) => list.includes(s));
}

export const hasGallery = (doc: Pick<LogicalDocument, 'project'>): boolean => activeSections(doc).length > 0;

function sectionsOp(doc: LogicalDocument, sections: GallerySection[]): Operation[] {
  const had = (doc.project as { gallery?: unknown }).gallery !== undefined;
  if (!sections.length) return had ? [{ op: 'remove', path: PROJECT_GALLERY }] : [];
  return [{ op: had ? 'replace' : 'add', path: PROJECT_GALLERY, value: { sections } as never }];
}

/** "Este jogo tem galeria": ligar começa com as três seções, desligar apaga o campo. */
export const setGalleryEnabled: Command<{ on: boolean; sections?: GallerySection[] }> = {
  id: 'gallery.enabled.set',
  label: (a) => lab(a.on ? 'gallery_on' : 'gallery_off'),
  build(doc, a) {
    if (!a.on) return sectionsOp(doc, []);
    if (hasGallery(doc)) return [];
    return sectionsOp(doc, a.sections?.length ? a.sections : [...GALLERY_SECTIONS]);
  },
};

/** Liga ou desliga uma seção. Desligar a última desliga a galeria (o schema pede de 1 a 3 itens). */
export const setGallerySection: Command<{ section: GallerySection; on: boolean }> = {
  id: 'gallery.section.set',
  label: (a) => lab(a.on ? 'gallery_section_on' : 'gallery_section_off', { section: lab(`gallery_section_${a.section}`) }),
  build(doc, a) {
    const now = activeSections(doc);
    const next = GALLERY_SECTIONS.filter((s) => (s === a.section ? a.on : now.includes(s)));
    return JSON.stringify(next) === JSON.stringify(now) ? [] : sectionsOp(doc, next);
  },
};

/** Marca vários assets de uma vez (usa o mesmo patch do Asset Manager). */
export const markAssets: Command<{ ids: string[]; on: boolean }> = {
  id: 'gallery.assets.mark',
  label: (a) => lab(a.on ? 'gallery_assets_on' : 'gallery_assets_off', { count: a.ids.length }),
  build: (doc, a) => a.ids.flatMap((id) => setGallery.build(doc, { id, on: a.on })),
};

// ---------------------------------------------------------------------------------------------
// Sugestões ao ligar (Req §11.1)
// ---------------------------------------------------------------------------------------------

export interface GallerySuggestion {
  /** Cenários mostrados em cenas que terminam com um final. */
  images: string[];
  /** Músicas tocadas nas cenas. */
  music: string[];
}

function* walk(nodes: unknown): Generator<Json> {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes as Json[]) if (n && typeof n === 'object') yield n;
}

/** Cenas que terminam com um final (`end` com `ending`) mostram cenários que valem uma CG. Músicas: todas as tocadas. */
export function suggestGallery(doc: LogicalDocument): GallerySuggestion {
  const assets = assetsOf(doc);
  const images = new Set<string>();
  const music = new Set<string>();
  for (const scene of Object.values(doc.scenes)) {
    const nodes = [...walk((scene as Json).nodes)];
    const endsWithEnding = nodes.some((n) => typeof n.ending === 'string' && n.ending !== '');
    for (const n of nodes) {
      const id = typeof n.asset === 'string' ? n.asset : null;
      if (!id || !assets[id]) continue;
      if (n.type === 'background' && endsWithEnding && gallerySectionOf(assets[id]!.type) === 'images') images.add(id);
      if (n.type === 'audio' && n.channel === 'music' && n.action === 'play' && gallerySectionOf(assets[id]!.type) === 'music') music.add(id);
    }
  }
  const fresh = (ids: Set<string>) => [...ids].filter((id) => assets[id]!.gallery !== true).sort();
  return { images: fresh(images), music: fresh(music) };
}

// ---------------------------------------------------------------------------------------------
// "Botão que resolve" dos avisos U011, U013 e U014
// ---------------------------------------------------------------------------------------------

export interface ProblemFix {
  label: string;
  command: Command<never>;
  args: unknown;
}

const fix = <A,>(label: string, command: Command<A>, args: A): ProblemFix => ({ label, command: command as unknown as Command<never>, args });

/**
 * Correções de um aviso da galeria. `where` e `detail` são os do validador.
 * - U011 (seção ligada e vazia): desligar a seção.
 * - U013 (asset que não aparece): ligar a seção do tipo dele, ou desmarcar o asset.
 * - U014 (tela ou ação de galeria sem galeria): ligar a galeria.
 */
export function galleryFixes(code: string, where: string, detail: string, doc: LogicalDocument): ProblemFix[] {
  if (code === 'U014') return [fix('Ligar a galeria', setGalleryEnabled, { on: true })];
  if (code === 'U011') {
    const section = GALLERY_SECTIONS.find((s) => detail.includes(s));
    return section ? [fix(`Desligar a seção ${SECTION_LABEL[section]}`, setGallerySection, { section, on: false })] : [];
  }
  if (code === 'U013') {
    const id = where.split('#')[1];
    const asset: AssetRecord | undefined = id ? assetsOf(doc)[id] : undefined;
    if (!id || !asset) return [];
    const section = gallerySectionOf(asset.type);
    const out: ProblemFix[] = [];
    if (section) out.push(fix(`Ligar a seção ${SECTION_LABEL[section]}`, setGallerySection, { section, on: true }));
    out.push(fix('Tirar da galeria', setGallery, { id, on: false }));
    return out;
  }
  return [];
}
