import { create } from 'zustand';

/** O que está selecionado no editor aberto, para o rodapé de status (F5.7, #321). Quem edita publica; sem seleção, `null`. */
export interface SelectionInfo {
  scene: string;
  sceneId: string;
  /** Posição do passo selecionado (1…total), ou `null` se só a cena está aberta. */
  step: { id: string; n: number; total: number; type: string } | null;
}

export const useSelectionInfo = create<{ info: SelectionInfo | null; set: (info: SelectionInfo | null) => void }>((set) => ({ info: null, set: (info) => set({ info }) }));
