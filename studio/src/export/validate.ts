import type { LogicalDocument } from '../document';
import type { ProjectFs } from '../project-manager/fs';
import { validateDocument, type Problem } from '../validation/engine';
import { readExternalFiles } from '../validation/external';
import type { PluginManagerIo } from '../plugin-manager/io';
import { loadValidatorSpecs } from '../validation/specs';

/**
 * Regras que dependem do manifesto de um plugin. Com plugin de `catalog:`/`github:`, o Studio ainda não tem
 * o manifesto na memória (W004: "manifesto não fornecido"), então estes erros não são conferíveis aqui.
 */
const NEEDS_PLUGIN_MANIFEST = new Set(['P002', 'P020', 'U001']);

/**
 * Quando há plugin sem manifesto (W004), os erros que dependem dele passam a avisos: o `vnstudio build` roda o
 * mesmo validador com os plugins do lock e é quem decide (BS §3.1 passo 1); se achar o erro, o assistente
 * mostra o motivo da parada.
 */
export function demoteUnverifiable(problems: readonly Problem[]): Problem[] {
  if (!problems.some((p) => p.code === 'W004')) return [...problems];
  return problems.map((p) =>
    p.severity === 'error' && NEEDS_PLUGIN_MANIFEST.has(p.code)
      ? { ...p, severity: 'warning', message: `${p.message} O Studio ainda não conferiu o plugin; o build confere com os arquivos do plugin.` }
      : p,
  );
}

/** Content Validator com as regras de exportação (BS §3.1 passo 1; R021, P013, W013 e U009 como erro). */
export async function validateForExport(fs: ProjectFs, root: string, doc: LogicalDocument, io?: PluginManagerIo): Promise<Problem[]> {
  const [specs, external] = await Promise.all([loadValidatorSpecs(), readExternalFiles(fs, root, doc, io)]);
  return demoteUnverifiable(validateDocument(specs, { doc, root, external, export: true }));
}
