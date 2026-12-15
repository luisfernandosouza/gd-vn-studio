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
  /** Assets com tipo e caminho, para escolher pelo nome e mostrar a miniatura (F3.4). */
  assetInfo?: { id: string; type: string; path: string }[];
  /** Expressões de cada personagem e o asset de sprite de cada uma (F3.4). */
  characterLooks?: Record<string, { expressions: string[]; sprites: Record<string, string>; defaultExpression?: string }>;
  /** Finais já usados no projeto, para reaproveitar o id em vez de digitar (F3.4). */
  endings?: string[];
  /** Eventos `story.*` já emitidos no projeto (F3.4). */
  events?: string[];
  /** Atividades dos plugins instalados, `<namespace>.<atividade>` (F3.4). */
  activities?: { value: string; label: string; plugin: string }[];
  /** Variáveis que condições e efeitos desta cena podem citar (Condition Editor, M6-06). */
  variables: VarInfo[];
}

export const EditorCtx = createContext<EditorContext | null>(null);

export function useEditor(): EditorContext {
  const ctx = useContext(EditorCtx);
  if (!ctx) throw new Error('EditorCtx ausente');
  return ctx;
}
