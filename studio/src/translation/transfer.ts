import type { LogicalDocument } from '../document';
import { decodeCsv, encodeCsv } from './csv';
import { buildRows, COLUMN_WIDTHS, parseTable, sheetFileName, toTable, type ImportPlan, planImport } from './sheet';
import { decodeXlsx, encodeXlsx } from './xlsx';

export type SheetFormat = 'xlsx' | 'csv';

/** Planilha de um idioma pronta para gravar: nome do arquivo e conteúdo. */
export function exportSheet(doc: LogicalDocument, lang: string, format: SheetFormat): { fileName: string; data: Uint8Array | string; rows: number } {
  const rows = buildRows(doc, lang);
  const table = toTable(rows);
  const title = typeof doc.project.title === 'string' ? doc.project.title : 'projeto';
  const fileName = sheetFileName(title, lang, format);
  return { fileName, rows: rows.length, data: format === 'csv' ? encodeCsv(table) : encodeXlsx(table, { sheetName: lang, widths: COLUMN_WIDTHS }) };
}

const looksLikeZip = (b: Uint8Array): boolean => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b;

/** Lê o conteúdo de um `.xlsx` ou `.csv` (pelo conteúdo, não pela extensão) e planeja a importação. */
export function planSheetImport(doc: LogicalDocument, lang: string, bytes: Uint8Array): ImportPlan {
  const table = looksLikeZip(bytes) ? decodeXlsx(bytes) : decodeCsv(new TextDecoder('utf-8').decode(bytes));
  return planImport(doc, lang, parseTable(table).rows);
}
