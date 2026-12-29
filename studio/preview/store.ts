import { create } from 'zustand';
import type { PreviewSession } from './session';

/**
 * A sessão do Preview aberta no painel. Os editores (M6-02 em diante) chamam
 * `usePreviewStore.getState().session?.update(input)` a cada edição.
 */
export interface PreviewStoreState {
  session: PreviewSession | null;
  setSession: (session: PreviewSession | null) => void;
  /** O que o painel montado sabe fazer por quem está fora dele; `null` sem painel (projeto fechado, testes). */
  controls: PreviewControls | null;
  setControls: (controls: PreviewControls | null) => void;
}

export interface PreviewControls {
  /** Abre o Preview (painel ou janela, conforme a preferência) e espera ele ficar pronto. */
  open: () => Promise<void>;
  /** Relê o projeto do disco e manda ao Preview o que mudou. */
  refresh: () => Promise<void>;
}

export const usePreviewStore = create<PreviewStoreState>()((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  controls: null,
  setControls: (controls) => set({ controls }),
}));
