/** Assistente de exportação e relatório de build (M7-06; Req §7.1, §7.2). */
export { BuildReport } from './BuildReport';
export { ExportWizard } from './ExportWizard';
export { nativeExportIo, pngSize, type BuildOutcome, type BuildRequest, type ExportIo, type Platform } from './io';
export { explainLine, explainStop } from './messages';
export { applyDraft, draftFromProject, draftIssues, PLATFORMS } from './model';
export { validateForExport } from './validate';
