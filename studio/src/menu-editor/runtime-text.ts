import type { LogicalDocument } from '../document';
import type { Json } from './model';

/** Textos que o preset dá ao runtime (`runtime/settings/…`), por idioma: aparecem nos controles das telas. */
const CATALOGS = import.meta.glob<{ strings: Record<string, unknown> }>('../../../docs/specs/presets/classic/locales/*.json', { eager: true, import: 'default' });
const byLocale = new Map(Object.entries(CATALOGS).map(([path, c]) => [path.replace(/^.*\/|\.json$/g, ''), c.strings]));

const textOf = (entry: unknown): string | null => (typeof entry === 'string' ? entry : typeof (entry as Json | null | undefined)?.text === 'string' ? String((entry as Json).text) : null);

/** Texto de uma chave de tradução do jogo num idioma, ou `null` se não há. */
export const localeText = (doc: LogicalDocument, locale: string, key: string): string | null => textOf((doc.locales[locale] as Json | undefined)?.[key]);

/** Texto do próprio runtime no idioma da prévia: a tradução do projeto, a do preset ou `fallback`. */
export const runtimeTextIn =
  (doc: LogicalDocument, locale: string) =>
  (key: string, fallback: string): string =>
    localeText(doc, locale, key) ?? textOf(byLocale.get(locale)?.[key]) ?? fallback;
