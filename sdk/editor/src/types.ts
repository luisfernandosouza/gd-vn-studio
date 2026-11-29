/** Tipos da API das Editor Extensions (Plugin SDK §10.3). */
import type { Scene } from '@vnstudio/plugin-schema';

/** Erro com que toda chamada da bridge rejeita (Plugin SDK §10.3). */
export interface VNError {
  code: string;
  message: string;
}

/** Devolvido por todo `register`/`on` da API: desfaz o registro. */
export interface Disposable {
  dispose(): void;
}

export type AssetType = 'image' | 'sprite' | 'background' | 'audio_music' | 'audio_sfx' | 'audio_voice' | 'video' | 'font' | 'other';

export type StudioEventName =
  | 'project.opened'
  | 'project.saved'
  | 'scene.selected'
  | 'node.selected'
  | 'selection.changed'
  | 'preview.started'
  | 'preview.stopped';

export interface ValidationIssue {
  /** Ponteiro JSON para o trecho que falhou. */
  path: string;
  message: string;
}

export interface AssetInfo {
  id: string;
  type: AssetType;
  tags?: string[];
}

export interface SceneSummary {
  id: string;
  title: string;
  chapter?: string;
}

export interface VariableInfo {
  /** Chave completa com o escopo, como as condições a citam (`global.player_money`). */
  key: string;
  scope: 'global' | 'character' | 'chapter' | 'scene';
  type: string;
  name?: string;
}

export interface VariableChange {
  key: string;
  old: unknown;
  new: unknown;
}

/** Operação JSON Patch (RFC 6902) sobre o documento lógico (§10.4.1). */
export type JsonPatchOperation =
  | { op: 'add' | 'replace' | 'test'; path: string; value: unknown }
  | { op: 'remove'; path: string }
  | { op: 'move' | 'copy'; path: string; from: string };

/** Uma edição: entra no undo/redo como um passo só (§10.4). */
export interface ProjectEdit {
  /** O que o autor lê em "Desfazer <label>". */
  label?: string;
  patch: JsonPatchOperation[];
}

/** O que o Studio entrega ao inspetor de um nó de atividade do plugin. */
export interface NodeInspectorInput {
  scene: string;
  node: string;
  /** O nó como está no documento. */
  value: unknown;
}

export interface NodeInspector {
  /** Desenha o inspetor em `el`; a função devolvida roda quando o nó deixa de estar selecionado. */
  render(el: HTMLElement, input: NodeInspectorInput): void | (() => void);
}

export interface PanelView {
  render(el: HTMLElement): void | (() => void);
}

export interface PluginContext {
  readonly pluginId: string;
  readonly namespace: string;
  readonly sdkVersion: string;
  /** UUIDv7 para nós, opções e entidades novas (síncrono, sem bridge). */
  ids: { newEntityId(): string };
  config: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  panels: {
    register(id: string, view: PanelView): Disposable;
    reveal(id: string): Promise<void>;
  };
  commands: {
    register(id: string, run: (...args: unknown[]) => unknown): Disposable;
    execute(id: string, ...args: unknown[]): Promise<unknown>;
  };
  events: {
    on(name: StudioEventName, cb: (payload: unknown) => void): Disposable;
  };
  schemas: {
    validate(schemaRef: string, data: unknown): Promise<ValidationIssue[]>;
  };
  assets: {
    list(filter?: { type?: AssetType; tag?: string }): Promise<AssetInfo[]>;
    /** URL temporária, só leitura. */
    getUrl(assetId: string): Promise<string>;
    /** `assets.write`. */
    import(file: File, opts: { id: string; type: AssetType }): Promise<AssetInfo>;
  };
  narrative: {
    getScene(id: string): Promise<Scene>;
    listScenes(filter?: { chapter?: string }): Promise<SceneSummary[]>;
    listVariables(): Promise<VariableInfo[]>;
    /** `project.read`: trecho do documento lógico (§10.4). */
    getDocument(pointer?: string): Promise<unknown>;
    /** `project.write`: entra no undo/redo. */
    applyEdit(edit: ProjectEdit): Promise<void>;
    registerNodeInspector(activityId: string, inspector: NodeInspector): Disposable;
  };
  notifications: {
    show(msg: string, level?: 'info' | 'warning' | 'error'): void;
  };
  preview: {
    start(opts: { scene?: string; node?: string; variables?: Record<string, unknown> }): Promise<void>;
    onStateChanged(cb: (changes: VariableChange[]) => void): Disposable;
  };
}

/** O módulo `editor/dist/index.js` de um plugin (§10.2, §10.5). */
export interface EditorExtensionModule {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  migrateConfig?(config: unknown, fromVersion: string): unknown;
}
