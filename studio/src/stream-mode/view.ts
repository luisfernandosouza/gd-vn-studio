import { create } from 'zustand';

/**
 * Interruptor "Ver como modo stream" (Req §11.2): troca o roteiro, as miniaturas e o Editor de telas pela
 * versão censurada. Só muda o que o Studio mostra; nada no projeto é gravado.
 */
export interface StreamViewState {
  on: boolean;
  setOn: (on: boolean) => void;
}

export const useStreamView = create<StreamViewState>((set) => ({
  on: false,
  setOn: (on) => set({ on }),
}));
