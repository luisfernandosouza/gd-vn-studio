import { create } from 'zustand';
import { useValidationSession } from '../validation/session';

/**
 * Sobe quando muda algo dos plugins que não está no documento: o lock, o pacote no cache ou a confiança desta
 * máquina. Quem lê manifestos ou monta extensões observa este número, porque `plugins.json` sozinho não basta (#388, #401).
 */
export const usePluginRevision = create<{ revision: number }>(() => ({ revision: 0 }));

export function pluginsChanged(): void {
  usePluginRevision.setState((s) => ({ revision: s.revision + 1 }));
  void useValidationSession.getState().controller?.refreshExternal();
}
