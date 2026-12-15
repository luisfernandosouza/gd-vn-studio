import { create } from 'zustand';

/** Pedido a quem hospeda a doca (OpenProject) para abrir um painel dela, p. ex. o Preview a partir da aba Disponibilidade (F3.2). */
export interface DockRequestState {
  dock: 'problems' | 'preview' | null;
  /** Sobe a cada pedido, inclusive repetido. */
  seq: number;
  open: (dock: 'problems' | 'preview') => void;
}

export const useDockRequest = create<DockRequestState>((set) => ({ dock: null, seq: 0, open: (dock) => set((s) => ({ dock, seq: s.seq + 1 })) }));
