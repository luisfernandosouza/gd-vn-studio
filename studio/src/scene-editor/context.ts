import { createContext, useContext } from 'react';
import type { DocumentStore } from '../document';

/** O que os campos do inspetor precisam saber do projeto para oferecer listas (Req §1: o autor escolhe pelo nome). */
export interface EditorContext {
  store: DocumentStore;
  sceneId: string;
  nodeIds: string[];
  nodeLabels: Record<string, string>;
  characters: { id: string; name: string }[];
  assets: string[];
  sets: string[];
  scenes: { id: string; title: string }[];
}

export const EditorCtx = createContext<EditorContext | null>(null);

export function useEditor(): EditorContext {
  const ctx = useContext(EditorCtx);
  if (!ctx) throw new Error('EditorCtx ausente');
  return ctx;
}
