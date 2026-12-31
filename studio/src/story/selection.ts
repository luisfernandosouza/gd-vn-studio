import type { DocumentStore } from '../document';

/** Onde o autor estava na história: trocar de aba e voltar, ou ir de uma aba à outra, continua do mesmo ponto (#402). */
export interface StorySelection {
  sceneId?: string;
  nodeId?: string | null;
  /** Capítulo à vista em Capítulos e cenas; `null` = cenas sem capítulo. */
  chapterId?: string | null;
  /** Capítulos recolhidos na árvore. */
  closed?: ReadonlySet<string>;
  /** "Regras do capítulo" abertas. */
  rulesOpen?: boolean;
}

const byStore = new WeakMap<DocumentStore, StorySelection>();

export const storySelection = (store: DocumentStore): StorySelection => byStore.get(store) ?? {};
export const rememberSelection = (store: DocumentStore, part: StorySelection): void => void byStore.set(store, { ...byStore.get(store), ...part });
