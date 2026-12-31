import { create } from 'zustand';

/**
 * Interruptor "Ver como modo stream" (Req §11.2): troca o roteiro, as miniaturas e o Editor de telas pela
 * versão censurada. Só muda o que o Studio mostra; nada no projeto é gravado.
 */
export interface StreamViewState {
  on: boolean;
  setOn: (on: boolean) => void;
  /** O autor pediu os campos de censura no inspetor de um projeto que ainda não usa o modo stream. */
  fields: boolean;
  showFields: () => void;
}

export const useStreamView = create<StreamViewState>((set) => ({
  on: false,
  setOn: (on) => set({ on }),
  fields: false,
  showFields: () => set({ fields: true }),
}));
