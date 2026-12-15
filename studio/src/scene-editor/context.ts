import { createContext, useContext } from 'react';
import type { DocumentStore } from '../document';
import type { FormSchema } from '../ui/SchemaForm';
import type { VarInfo } from './logic';

export interface ActivityDef {
  name: string;
  params_schema?: FormSchema;
  outcomes: string[];
  outcome_labels: Record<string, string>;
  suggested_effects: { id: string; label: string; op: string; variable_type: string; value: unknown }[];
  skippable: boolean;
  default_outcome?: string;
}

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
  /** Finais declarados em `project.json → endings` (R012): o autor escolhe, não digita o id (F3.4). */
  endings?: { id: string; title: string }[];
  /** Eventos `story.*` declarados em `project.json → events` (W015) (F3.4). */
  events?: { name: string; description?: string }[];
  /** Eventos que os plugins instalados emitem (`plugin.json → events.emits`), p. ex. `fishing.completed` (F3.4). */
  pluginEvents?: { name: string; plugin: string }[];
  /** Atividades dos plugins instalados, `<namespace>.<atividade>` (F3.4). */
  activities?: { value: string; label: string; plugin: string }[];
  /** O que cada atividade declara no manifesto (`plugin.json`), por `<namespace>.<atividade>`: alimenta o formulário do passo de plugin (F3.12). */
  activityDefs?: Record<string, ActivityDef>;
  /** Variáveis que condições e efeitos desta cena podem citar (Condition Editor, M6-06). */
  variables: VarInfo[];
}

export const EditorCtx = createContext<EditorContext | null>(null);

export function useEditor(): EditorContext {
  const ctx = useContext(EditorCtx);
  if (!ctx) throw new Error('EditorCtx ausente');
  return ctx;
}
