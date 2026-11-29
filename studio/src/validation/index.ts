/** Validação contínua com erros clicáveis (M6-03): Content Validator sobre o documento em memória (Req §1, §6). */
export { createValidationController, type ValidationController, type ValidationOptions, type ValidationState } from './controller';
export { validateDocument, type Problem, type ValidationInput } from './engine';
export { describePlace, friendlyMessage, locate } from './locate';
export { useValidationSession } from './session';
export { ProblemsPanel } from './ProblemsPanel';
