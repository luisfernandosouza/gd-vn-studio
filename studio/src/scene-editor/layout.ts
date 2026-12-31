import { create } from 'zustand';

const KEY = 'vnstudio.sceneInspector';

/** O inspetor do Editor de cenas aberto ou recolhido. Fica lembrado nesta máquina; nada vai para o projeto. */
export const useEditorLayout = create<{ inspector: boolean; setInspector: (open: boolean) => void }>((set) => ({
  inspector: globalThis.localStorage?.getItem(KEY) !== 'closed',
  setInspector: (inspector) => {
    try {
      globalThis.localStorage?.setItem(KEY, inspector ? 'open' : 'closed');
    } catch {
      // sem armazenamento, vale só enquanto o app está aberto
    }
    set({ inspector });
  },
}));
