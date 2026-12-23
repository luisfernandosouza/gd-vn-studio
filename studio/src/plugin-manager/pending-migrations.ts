/**
 * Atualizações de MAJOR cuja config ainda precisa passar pelo `migrateConfig` da Editor Extension (Plugin SDK
 * §10.5). O Plugin Manager anota; a doca de extensões chama quando a versão nova estiver rodando.
 */
import { create } from 'zustand';

export const usePendingMigrations = create<{ from: Record<string, string>; add(id: string, from: string): void; done(id: string): void }>((set) => ({
  from: {},
  add: (id, from) => set((s) => ({ from: { ...s.from, [id]: s.from[id] ?? from } })),
  done: (id) => set((s) => ({ from: Object.fromEntries(Object.entries(s.from).filter(([k]) => k !== id)) })),
}));
