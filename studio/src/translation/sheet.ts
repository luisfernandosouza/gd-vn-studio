import type { Command, LogicalDocument, Operation } from '../document';
import { formatPointer } from '../document';
import { markupError } from './markup';
import { sourceHash } from './sha256';
import { collectSourceTexts, type SourceText } from './source-texts';
import { lab } from '../document/label';

/**
 * Planilha de tradução (Req §9). Uma planilha por idioma, com as colunas abaixo, nesta ordem. O texto
 * original sai do idioma-fonte (`default_locale`, escrito inline); a tradução e o status vêm de
 * `locales/<lang>/` (Data Model §9).
 */
export const COLUMNS = ['chave', 'contexto', 'texto original', 'tradução', 'status', 'source_hash'] as const;
export const COLUMN_WIDTHS = [48, 40, 60, 60, 14, 20] as const;

export type SheetStatus = 'rascunho' | 'revisada' | 'desatualizada';

export interface SheetRow {
  key: string;
  context: string;
  source: string;
  translation: string;
  status: SheetStatus;
  hash: string;
}

type Json = Record<string, unknown>;

/** Entrada de `locales/<lang>/`: o texto, ou `{ text, source_hash?, status? }`. */
export interface LocaleEntry {
  text: string;
  source_hash?: string;
  status?: 'draft' | 'reviewed';
}

export function readEntry(raw: unknown): LocaleEntry | null {
  if (typeof raw === 'string') return { text: raw };
  if (raw && typeof raw === 'object' && typeof (raw as Json).text === 'string') return raw as LocaleEntry;
  return null;
}

/**
 * `desatualizada` nunca é gravada: o texto-fonte mudou depois da tradução se o `source_hash` guardado
 * não bate com o do texto de hoje. Tradução sem `source_hash` (escrita à mão) não tem como ser julgada.
 */
export function isStale(entry: LocaleEntry | null, source: string): boolean {
  return !!entry?.source_hash && entry.source_hash !== sourceHash(source);
}

function sourceLocale(doc: LogicalDocument): string {
  return typeof doc.project.default_locale === 'string' ? doc.project.default_locale : '';
}

/** Linhas da planilha de um idioma, na ordem de leitura. */
export function buildRows(doc: LogicalDocument, lang: string, sources: readonly SourceText[] = collectSourceTexts(doc)): SheetRow[] {
  if (lang === sourceLocale(doc)) throw new Error(`${lang} é o idioma-fonte do projeto: a planilha é de um idioma de tradução.`);
  const strings = doc.locales[lang] ?? {};
  return sources.map((s) => {
    const entry = readEntry(strings[s.key]);
    const status: SheetStatus = isStale(entry, s.text) ? 'desatualizada' : entry?.status === 'reviewed' ? 'revisada' : 'rascunho';
    return { key: s.key, context: s.context, source: s.text, translation: entry?.text ?? '', status, hash: sourceHash(s.text) };
  });
}

export const toTable = (rows: readonly SheetRow[]): string[][] => [[...COLUMNS], ...rows.map((r) => [r.key, r.context, r.source, r.translation, r.status, r.hash])];

export const sheetFileName = (title: string, lang: string, ext: 'xlsx' | 'csv'): string => {
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'projeto';
  return `traducao-${slug}-${lang}.${ext}`;
};

/** Lê a tabela (CSV ou XLSX) pelos nomes das colunas, sem depender da ordem. */
export function parseTable(table: readonly (readonly string[])[]): { rows: Pick<SheetRow, 'key' | 'translation' | 'status' | 'hash'>[] } {
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (name: string): number => header.indexOf(name);
  const need = ['chave', 'tradução', 'source_hash'];
  const missing = need.filter((n) => col(n) < 0);
  if (missing.length) throw new Error(`A planilha não tem a coluna ${missing.map((m) => `"${m}"`).join(', ')}. Use a planilha gerada por "Exportar para tradução".`);
  const cell = (r: readonly string[], name: string): string => (r[col(name)] ?? '').trim();
  const rows = table
    .slice(1)
    .filter((r) => cell(r, 'chave') !== '')
    .map((r) => {
      const status = cell(r, 'status').toLowerCase();
      return {
        key: cell(r, 'chave'),
        translation: (r[col('tradução')] ?? '').replace(/\r\n?/g, '\n'),
        status: (status === 'revisada' || status === 'desatualizada' ? status : 'rascunho') as SheetStatus,
        hash: cell(r, 'source_hash').toLowerCase(),
      };
    });
  return { rows };
}

export interface ImportSummary {
  /** Chave sem tradução antes e com texto agora. */
  added: number;
  /** Tradução que já existia e mudou de texto. */
  changed: number;
  /** Linhas iguais ao que já está gravado. */
  unchanged: number;
  /** `source_hash` não bate com o texto de hoje (ou a linha continua marcada `desatualizada`): ignoradas. */
  stale: number;
  /** Chave que não existe mais no projeto. */
  orphans: number;
  /** Marcas de texto desequilibradas ou inválidas (Data Model §9.1): ignoradas. */
  invalidMarkup: number;
  /** Linhas sem tradução: nada a gravar. */
  empty: number;
}

export interface ImportProblem {
  key: string;
  kind: 'stale' | 'orphan' | 'markup';
  message: string;
}

export interface ImportPlan {
  summary: ImportSummary;
  /** Entradas a gravar em `locales/<lang>/`, por chave. */
  entries: Record<string, LocaleEntry>;
  problems: ImportProblem[];
}

/** Decide o que a planilha grava, sem tocar no documento. */
export function planImport(doc: LogicalDocument, lang: string, rows: readonly Pick<SheetRow, 'key' | 'translation' | 'status' | 'hash'>[], sources: readonly SourceText[] = collectSourceTexts(doc)): ImportPlan {
  const byKey = new Map(sources.map((s) => [s.key, s]));
  const strings = doc.locales[lang] ?? {};
  const summary: ImportSummary = { added: 0, changed: 0, unchanged: 0, stale: 0, orphans: 0, invalidMarkup: 0, empty: 0 };
  const entries: Record<string, LocaleEntry> = {};
  const problems: ImportProblem[] = [];
  for (const row of rows) {
    const source = byKey.get(row.key);
    if (!source) {
      summary.orphans++;
      problems.push({ key: row.key, kind: 'orphan', message: 'a chave não existe mais no projeto' });
      continue;
    }
    if (row.translation.trim() === '') {
      summary.empty++;
      continue;
    }
    const current = sourceHash(source.text);
    const existing = readEntry(strings[row.key]);
    if (row.hash !== current || (row.status === 'desatualizada' && existing?.text === row.translation)) {
      summary.stale++;
      problems.push({ key: row.key, kind: 'stale', message: 'o texto original mudou depois da exportação (ou a linha continua desatualizada)' });
      continue;
    }
    const error = source.markup ? markupError(row.translation) : null;
    if (error) {
      summary.invalidMarkup++;
      problems.push({ key: row.key, kind: 'markup', message: error });
      continue;
    }
    if (!existing) summary.added++;
    else if (existing.text !== row.translation) summary.changed++;
    else summary.unchanged++;
    const next: LocaleEntry = { text: row.translation, source_hash: current, status: row.status === 'revisada' ? 'reviewed' : 'draft' };
    if (existing && existing.text === next.text && existing.source_hash === next.source_hash && existing.status === next.status) continue;
    entries[row.key] = next;
  }
  return { summary, entries, problems };
}

/** Quantas traduções do idioma estão desatualizadas, e quantas chaves ainda não têm tradução. */
export function translationProgress(doc: LogicalDocument, lang: string, sources: readonly SourceText[] = collectSourceTexts(doc)): { total: number; translated: number; stale: number; missing: number } {
  const strings = doc.locales[lang] ?? {};
  let translated = 0;
  let stale = 0;
  for (const s of sources) {
    const entry = readEntry(strings[s.key]);
    if (!entry || entry.text === '') continue;
    translated++;
    if (isStale(entry, s.text)) stale++;
  }
  return { total: sources.length, translated, stale, missing: sources.length - translated };
}

/** Grava a tradução no documento lógico: um passo de undo. Idioma novo entra em `project.locales`. */
export const importTranslation: Command<{ lang: string; entries: Record<string, LocaleEntry> }> = {
  id: 'translation.import',
  label: ({ lang }) => lab('import_translation', { lang }),
  build(doc: LogicalDocument, { lang, entries }): Operation[] {
    const ops: Operation[] = [];
    const declared = Array.isArray(doc.project.locales) ? (doc.project.locales as unknown[]) : null;
    if (declared && !declared.includes(lang)) ops.push({ op: 'add', path: formatPointer(['project', 'locales', '-']), value: lang });
    if (!doc.locales[lang]) ops.push({ op: 'add', path: formatPointer(['locales', lang]), value: {} });
    for (const [key, entry] of Object.entries(entries)) ops.push({ op: 'add', path: formatPointer(['locales', lang, key]), value: entry });
    return ops;
  },
};
