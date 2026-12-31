import { create } from 'zustand';

/**
 * "Ir até lá": o ponto do projeto que um editor deve mostrar (Req §1 princípio 3, Req §6). Quem pede
 * (painel de problemas, buscas, links entre editores) chama `reveal`; o editor dono de cada tipo de
 * alvo observa `target`, abre o que for preciso, seleciona o ponto e chama `clear`.
 *
 * Os ids são os do documento lógico (UUIDv7 de cenas, passos, capítulos e personagens; ids curtos de
 * telas, cenários, elementos e hotspots). Nunca nomes de arquivo.
 */
export type RevealTarget =
  | { kind: 'scene'; sceneId: string; nodeId?: string; /** O agendamento da cena, que se edita em Capítulos e cenas. */ part?: 'scheduling' }
  | { kind: 'chapter'; chapterId: string }
  | { kind: 'character'; characterId: string }
  | { kind: 'ui'; screenId: string; elementId?: string }
  | { kind: 'set'; setId: string; hotspotId?: string }
  | { kind: 'variable'; key?: string }
  | { kind: 'asset'; assetId?: string }
  | { kind: 'plugin'; pluginId?: string }
  | { kind: 'locale'; lang: string }
  | { kind: 'theme' }
  /** `project.json`; `section` é o campo (`build`, `gallery`, `content_filter`…). */
  | { kind: 'project'; section?: string }
  /** Sem dono conhecido: o caminho do arquivo como o validador o citou. */
  | { kind: 'file'; path: string };

export interface RevealState {
  target: RevealTarget | null;
  /** Sobe a cada pedido, inclusive para o mesmo alvo (o editor mostra de novo). */
  seq: number;
  reveal: (target: RevealTarget) => void;
  clear: () => void;
}

export const useReveal = create<RevealState>((set) => ({
  target: null,
  seq: 0,
  reveal: (target) => set((s) => ({ target, seq: s.seq + 1 })),
  clear: () => set({ target: null }),
}));
