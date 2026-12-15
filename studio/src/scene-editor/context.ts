import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';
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

/**
 * A parte do contexto que muda pouco (F6.2, #328): o documento, a cena e as personagens. Campos simples (texto,
 * personagem, número) leem só isto, então digitar numa fala não redesenha os campos das outras 500 linhas.
 */
export interface EditorLiteContext {
  store: DocumentStore;
  sceneId: string;
  characters: { id: string; name: string }[];
}

export const EditorLiteCtx = createContext<EditorLiteContext | null>(null);

export function useEditorLite(): EditorLiteContext {
  const ctx = useContext(EditorLiteCtx);
  if (!ctx) throw new Error('EditorCtx ausente');
  return ctx;
}

/** Provê o contexto completo e o leve; o leve só muda de identidade quando o conteúdo muda de fato. */
export function EditorProvider({ value, children }: { value: EditorContext; children: ReactNode }) {
  const charactersKey = JSON.stringify(value.characters);
  const lite = useMemo<EditorLiteContext>(
    () => ({ store: value.store, sceneId: value.sceneId, characters: JSON.parse(charactersKey) as EditorLiteContext['characters'] }),
    [value.store, value.sceneId, charactersKey],
  );
  return createElement(EditorCtx.Provider, { value }, createElement(EditorLiteCtx.Provider, { value: lite }, children));
}
