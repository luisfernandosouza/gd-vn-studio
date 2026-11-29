import { create } from 'zustand';
import type { ValidationController } from './controller';

/** A validação do projeto aberto. `null` sem projeto aberto. Nasce e morre com `document/session.ts`. */
export const useValidationSession = create<{ controller: ValidationController | null }>(() => ({ controller: null }));
