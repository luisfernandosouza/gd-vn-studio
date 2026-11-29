/** Tradução por planilha (M7-08; Req §9). */
export { decodeCsv, encodeCsv } from './csv';
export { nativeSheetIo, type SheetIo } from './io';
export { markupError } from './markup';
export { sourceHash } from './sha256';
export {
  buildRows,
  COLUMNS,
  importTranslation,
  isStale,
  parseTable,
  planImport,
  translationProgress,
  type ImportPlan,
  type ImportSummary,
  type LocaleEntry,
  type SheetRow,
  type SheetStatus,
} from './sheet';
export { collectSourceTexts, type SourceText } from './source-texts';
export { exportSheet, planSheetImport, type SheetFormat } from './transfer';
export { TranslationPanel } from './TranslationPanel';
export { decodeXlsx, encodeXlsx } from './xlsx';
