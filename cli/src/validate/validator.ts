/**
 * Content Validator em Node: lê o projeto do disco e os schemas e presets das specs.
 * O núcleo (`core.ts`) não depende de Node; o Studio o usa com os arquivos do documento aberto.
 */
import { withBackend } from './files.js';
import { nodeBackend } from './node-backend.js';
import { validateWithEnv, type ValidateOptions, type ValidationResult } from './core.js';
import { findSpecs, schemasFor } from './specs-node.js';

export { formatDiagnostic, type Diagnostic, type Severity, type ValidateOptions, type ValidationResult } from './core.js';

/** Roda o validador num projeto (e nos plugins passados) e devolve erros e avisos. */
export function validateProject(root: string, pluginDirsIn: string[] = [], opts: ValidateOptions = {}): ValidationResult {
  const specs = findSpecs(opts.specsDir);
  const schemas = withBackend(nodeBackend, () => schemasFor(specs));
  return validateWithEnv({ fs: nodeBackend, schemas, presets: specs.presets }, root, pluginDirsIn, opts);
}
