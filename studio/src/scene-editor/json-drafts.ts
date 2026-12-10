import { create } from 'zustand';

/** Texto de um campo JSON que ainda não foi gravado, com o motivo quando não pôde ser. */
export interface JsonDraft {
  text: string;
  error: string | null;
}

interface JsonDraftsState {
  drafts: Record<string, JsonDraft>;
  set(key: string, draft: JsonDraft | null): void;
}

/**
 * Rascunhos dos campos JSON do inspetor (F1.6, #266), fora do componente: trocar de passo, de cena ou de
 * editor não descarta o texto digitado. Só some quando grava ou quando o autor escolhe descartar.
 * Chave: `<cena>/<passo><caminho>`.
 */
export const useJsonDrafts = create<JsonDraftsState>((set) => ({
  drafts: {},
  set: (key, draft) =>
    set((s) => {
      const drafts = { ...s.drafts };
      if (draft) drafts[key] = draft;
      else delete drafts[key];
      return { drafts };
    }),
}));

/** Quantos rascunhos não gravados a cena tem (para avisar fora do campo). */
export function pendingDrafts(drafts: Record<string, JsonDraft>, sceneId: string): string[] {
  return Object.keys(drafts).filter((k) => k.startsWith(`${sceneId}/`));
}
