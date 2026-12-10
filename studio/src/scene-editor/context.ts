import { createContext, useContext } from 'react';
import type { DocumentStore } from '../document';
import type { VarInfo } from './logic';

/** O que os campos do inspetor precisam saber do projeto para oferecer listas (Req §1: o autor escolhe pelo nome). */
export interface EditorContext {
  store: DocumentStore;
  sceneId: string;
  nodeIds: string[];
  nodeLabels: Record<string, string>;
  characters: { id: string; name: string }[];
  assets: string[];
  sets: string[];
  scenes: { id: string; title: string; chapter: string | null }[];
  chapters: { id: string; title: string }[];
  /** Variáveis que condições e efeitos desta cena podem citar (Condition Editor, M6-06). */
  variables: VarInfo[];
}

export const EditorCtx = createContext<EditorContext | null>(null);

export function useEditor(): EditorContext {
  const ctx = useContext(EditorCtx);
  if (!ctx) throw new Error('EditorCtx ausente');
  return ctx;
}
