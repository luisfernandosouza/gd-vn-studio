import type { LogicalDocument } from '../document';
import { joinPath } from '../project-manager/fs';
import type { Problem } from './engine';

type Json = Record<string, unknown>;

/**
 * Cobertura de caracteres de um arquivo de fonte (TTF, OTF ou TTC): lê a tabela `cmap` (formatos 4 e 12, os dois
 * que cobrem o Unicode) e diz se a fonte tem glifo para cada caractere (W020; UI Spec §7.2 e §11).
 */
export function fontCoverage(bytes: Uint8Array): ((codePoint: number) => boolean) | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number): number => (at + 2 <= view.byteLength ? view.getUint16(at) : 0);
  const u32 = (at: number): number => (at + 4 <= view.byteLength ? view.getUint32(at) : 0);
  const tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 12) return null;
  const base = tag(0) === 'ttcf' ? u32(12) : 0; // coleção: a primeira fonte
  const tables = u16(base + 4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const record = base + 12 + i * 16;
    if (tag(record) === 'cmap') cmap = u32(record + 8);
  }
  if (cmap < 0) return null;
  const checks: Array<(cp: number) => boolean> = [];
  for (let i = 0; i < u16(cmap + 2); i++) {
    const platform = u16(cmap + 4 + i * 8);
    const encoding = u16(cmap + 6 + i * 8);
    const sub = cmap + u32(cmap + 8 + i * 8);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const format = u16(sub);
    if (format === 4) {
      const count = u16(sub + 6) / 2;
      const ends = sub + 14;
      const starts = ends + count * 2 + 2;
      const deltas = starts + count * 2;
      const offsets = deltas + count * 2;
      checks.push((cp) => {
        if (cp > 0xffff) return false;
        for (let s = 0; s < count; s++) {
          if (cp > u16(ends + s * 2)) continue;
          const start = u16(starts + s * 2);
          if (cp < start) return false;
          const delta = u16(deltas + s * 2);
          const offset = u16(offsets + s * 2);
          if (offset === 0) return ((cp + delta) & 0xffff) !== 0;
          const glyph = u16(offsets + s * 2 + offset + (cp - start) * 2);
          return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
        }
        return false;
      });
    } else if (format === 12) {
      const groups = u32(sub + 12);
      checks.push((cp) => {
        for (let g = 0; g < groups; g++) {
          const at = sub + 16 + g * 12;
          if (cp >= u32(at) && cp <= u32(at + 4)) return u32(at + 8) + (cp - u32(at)) !== 0;
        }
        return false;
      });
    }
  }
  return checks.length ? (cp) => checks.some((c) => c(cp)) : null;
}

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const chars = (text: string): number[] => [...text].map((c) => c.codePointAt(0)!);
const LATIN = [...range(0x41, 0x5a), ...range(0x61, 0x7a)];

/**
 * Amostra de caracteres que o alfabeto do idioma exige. É uma amostra (as letras do idioma e os caracteres mais comuns
 * da escrita), não a varredura de todos os glifos: pega o caso óbvio de uma fonte sem o alfabeto, que é o que o W020 avisa.
 */
export function requiredCharacters(locale: string): number[] {
  const [lang = '', ...rest] = locale.split('-');
  switch (lang.toLowerCase()) {
    case 'ja':
      return chars('あいうえおアイウエオ日本語の人');
    case 'zh':
      return rest.includes('Hant') || rest.includes('TW') || rest.includes('HK') ? chars('的一是不了我們國說這') : chars('的一是不了我们国说这');
    case 'ko':
      return chars('한국어가나다라');
    case 'ru':
    case 'uk':
    case 'bg':
    case 'sr':
    case 'be':
      return [...range(0x430, 0x44f), ...chars('Ж')];
    case 'el':
      return [...range(0x3b1, 0x3c9)];
    case 'ar':
    case 'fa':
    case 'ur':
      return chars('ابتثجحخدذرزسشصضطظعغفقكلمنهوي');
    case 'he':
      return range(0x5d0, 0x5ea);
    case 'th':
      return chars('กขคงจชซดตนบปมยรลวสหอ');
    case 'hi':
      return chars('अआइईउऊएओकखगचजतदनपबमयरलवसह');
    case 'pt':
      return [...LATIN, ...chars('áàâãçéêíóôõúüÁÃÇÉÓÚ')];
    case 'es':
      return [...LATIN, ...chars('áéíñóúü¿¡ÁÉÍÑÓÚ')];
    case 'fr':
      return [...LATIN, ...chars('àâçéèêëîïôùûüÿœÀÇÉ')];
    case 'de':
      return [...LATIN, ...chars('äöüßÄÖÜ')];
    case 'it':
      return [...LATIN, ...chars('àèéìòùÀÈÉ')];
    default:
      return LATIN;
  }
}

/** `fonts.fallbacks[idioma]` é uma lista de assets de fonte (aceita um id solto); vale a primeira (UI Spec §7.2). */
const reserveIds = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

const STYLE_FONTS = ['dialogue', 'name', 'ui', 'title'] as const;

/** Cada fonte pedida pelo tema, com o arquivo (`assets/<path>`) quando o asset existe. */
function declaredFonts(doc: LogicalDocument): Array<{ slot: string; id: string; path: string | null }> {
  const fonts = (doc.theme.fonts ?? {}) as Json;
  const out: Array<{ slot: string; id: string; path: string | null }> = [];
  const asset = (id: string): string | null => {
    const entry = (doc.assets as Json)[id] as Json | undefined;
    return typeof entry?.path === 'string' ? entry.path : null;
  };
  for (const slot of STYLE_FONTS) {
    const id = fonts[slot];
    if (typeof id === 'string') out.push({ slot, id, path: asset(id) });
  }
  const fallbacks = (fonts.fallbacks ?? {}) as Json;
  for (const [lang, value] of Object.entries(fallbacks)) for (const id of reserveIds(value)) out.push({ slot: `fallbacks.${lang}`, id, path: asset(id) });
  return out;
}

/** Chave do que o W020 lê: muda quando o tema, os assets de fonte ou os idiomas mudam (para guardar o resultado). */
export function fontCheckKey(doc: LogicalDocument): string {
  return JSON.stringify([doc.project.locales, doc.theme.fonts, declaredFonts(doc).map((f) => [f.id, f.path])]);
}

const fallbackFor = (fallbacks: Json, locale: string): { key: string; id: string } | null => {
  const [lang = ''] = locale.split('-');
  for (const key of [locale, lang]) {
    const first = reserveIds(fallbacks[key])[0];
    if (first) return { key, id: first };
  }
  return null;
};

/**
 * W020 (UI Spec §7.2 e §11): idioma do projeto cujos caracteres nem a fonte do tema nem a reserva daquele idioma têm.
 * Só vale com fonte própria no tema; sem `fonts.fallbacks`, a reserva é a Noto do preset, que cobre os idiomas do build.
 * `read` lê o arquivo da fonte (caminho absoluto); fonte ilegível não gera aviso, porque aí não se sabe.
 */
export async function checkFontCoverage(doc: LogicalDocument, root: string, read: (path: string) => Promise<Uint8Array>): Promise<Problem[]> {
  const fonts = (doc.theme.fonts ?? {}) as Json;
  const styleSlots = STYLE_FONTS.filter((slot) => typeof fonts[slot] === 'string');
  const fallbacks = fonts.fallbacks as Json | undefined;
  if (styleSlots.length === 0 || fallbacks === undefined) return [];
  const locales = Array.isArray(doc.project.locales) ? (doc.project.locales as string[]) : [];
  const covers = new Map<string, ((cp: number) => boolean) | null>();
  const load = async (id: string): Promise<((cp: number) => boolean) | null> => {
    if (covers.has(id)) return covers.get(id)!;
    const entry = (doc.assets as Json)[id] as Json | undefined;
    let fn: ((cp: number) => boolean) | null = null;
    if (typeof entry?.path === 'string') {
      try {
        fn = fontCoverage(await read(joinPath(root, 'assets', entry.path)));
      } catch {
        fn = null;
      }
    }
    covers.set(id, fn);
    return fn;
  };
  const missing = async (id: string, locale: string): Promise<boolean | null> => {
    const fn = await load(id);
    return fn ? requiredCharacters(locale).some((cp) => !fn(cp)) : null;
  };
  const problems: Problem[] = [];
  for (const locale of locales) {
    let uncovered: string | null = null;
    const reserve = fallbackFor(fallbacks, locale);
    const reserveMissing = reserve ? await missing(reserve.id, locale) : null;
    for (const slot of styleSlots) {
      const id = fonts[slot] as string;
      const styleMissing = await missing(id, locale);
      if (styleMissing && (reserve === null || reserveMissing)) uncovered = slot;
    }
    if (!uncovered) continue;
    const reserveText = reserve ? ` A fonte de reserva “${reserve.id}” de ${reserve.key} também não tem esses caracteres.` : ` Não há fonte de reserva para ${locale} em fonts.fallbacks.`;
    problems.push({
      key: `W020|theme|${locale}|${uncovered}`,
      severity: 'warning',
      code: 'W020',
      message: `Textos em ${locale} usam caracteres que a fonte “${String(fonts[uncovered])}” do tema não tem.${reserveText}`,
      place: 'o tema do jogo',
      detail: `W020 theme.json fonts.${uncovered}: sem glifos para ${locale}`,
      target: { kind: 'theme' },
      where: 'theme.json',
    });
  }
  return problems;
}
