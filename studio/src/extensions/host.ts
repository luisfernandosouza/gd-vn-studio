/**
 * Host das Editor Extensions (M7-04, Plugin SDK §10): o lado do Studio da API Bridge.
 *
 * Cada plugin ativo tem um `ExtensionConnection`. Toda mensagem do plugin passa por `dispatch`, que
 *  1. confere a permissão efetiva do método (capacidade declarada no manifesto E concedida no projeto, §4.1);
 *  2. executa pela API do Studio, sem nunca dar ao plugin caminho de disco (§10.1);
 *  3. devolve só dados clonáveis; falhas viram `VNError { code, message }`.
 * Edições entram pelo mesmo `DocumentStore` do Studio com `source: 'plugin'`, então valem `FORBIDDEN_PATH`,
 * `CONFLICT` e o undo/redo do §10.4.
 */
import { BridgePeer, EVENT_CAPABILITY, PLUGIN_METHODS, type BridgeTransport, type PluginMethod } from '../../../sdk/editor/src/bridge';
import type {
  AssetInfo,
  JsonPatchOperation,
  NodeInspectorInput,
  ProjectEdit,
  SceneSummary,
  StudioEventName,
  ValidationIssue,
  VariableChange,
  VariableInfo,
} from '../../../sdk/editor/src/types';
import { VNError, type DocumentStore, type Operation } from '../document';
import { lab } from '../document/label';

export type NotifyLevel = 'info' | 'warning' | 'error';

export interface PluginIdentity {
  id: string;
  namespace: string;
  /** Capacidades de `capabilities.editor` do manifesto. */
  declared: readonly string[];
  /** Capacidades de editor concedidas no projeto (`grants.capabilities`, com ou sem o prefixo `editor:`). */
  granted: readonly string[];
  /** Ids (sem namespace) das atividades do manifesto: só delas o plugin registra inspetor. */
  activities?: readonly string[];
}

export interface ExtensionHostDeps {
  store: DocumentStore;
  notify(pluginId: string, message: string, level: NotifyLevel): void;
  /** Abre o Preview (painel) no ponto pedido (SDK §10.6). */
  startPreview(params: { scene?: string; node?: string; variables?: Record<string, unknown> }): Promise<void>;
  /** URL temporária e só de leitura do asset (nunca um caminho do disco). */
  assetUrl?(assetId: string): Promise<string>;
  importAsset?(file: { name: string; mime: string; bytes: ArrayBuffer }, opts: { id: string; type: string }): Promise<AssetInfo>;
  /** Valida `data` contra o schema nomeado (`$ref` das specs ou do próprio plugin). */
  validate?(pluginId: string, schemaRef: string, data: unknown): ValidationIssue[] | Promise<ValidationIssue[]>;
  /** Problemas de `value` como `config` do plugin, contra o `config_schema`; vazio = pode gravar. */
  validateConfig?(pluginId: string, value: unknown): ValidationIssue[] | Promise<ValidationIssue[]>;
  /** Mostra o painel do plugin. */
  revealPanel?(pluginId: string, panelId: string): void;
}

export const editorCapabilities = (p: PluginIdentity): Set<string> => {
  const norm = (c: string): string => (c.startsWith('editor:') ? c.slice('editor:'.length) : c);
  const granted = new Set(p.granted.map(norm));
  return new Set(p.declared.map(norm).filter((c) => granted.has(c)));
};

const denied = (id: string, method: string, cap: string): VNError =>
  new VNError('PERMISSION_DENIED', `O plugin ${id} não tem a capacidade "${cap}" para ${method}.`);

/** Prazo das chamadas do Studio à extensão (ms). Um comando pode esperar o autor, por isso o prazo maior. */
export const CALL_TIMEOUT_MS = 10_000;
export const COMMAND_TIMEOUT_MS = 120_000;

/** `SceneSummary` das cenas do documento. */
function summarize(scenes: Record<string, Record<string, unknown>>, chapter?: string): SceneSummary[] {
  return Object.entries(scenes)
    .filter(([, s]) => chapter === undefined || s.chapter === chapter)
    .map(([id, s]) => ({ id, title: String(s.title ?? id), ...(typeof s.chapter === 'string' ? { chapter: s.chapter } : {}) }));
}

function listVariables(store: DocumentStore): VariableInfo[] {
  const doc = store.getState().doc;
  const out: VariableInfo[] = [];
  const add = (scope: VariableInfo['scope'], list: unknown, prefix: string): void => {
    if (!Array.isArray(list)) return;
    for (const v of list as Record<string, unknown>[]) {
      out.push({ key: `${prefix}${String(v.key)}`, scope, type: String(v.type), ...(typeof v.name === 'string' ? { name: v.name } : {}) });
    }
  };
  add('global', doc.variables.global, 'global.');
  add('character', doc.variables.character, 'character.');
  for (const c of Object.values(doc.chapters)) add('chapter', c.variables, 'chapter.');
  for (const s of Object.values(doc.scenes)) add('scene', s.variables, 'scene.');
  return out;
}

/** Remove de um valor lido o que um plugin nunca vê (`access` das variáveis fica; segredos de build não). */
const clone = <T>(v: T): T => structuredClone(v);

export interface NodeInspectorRegistration {
  pluginId: string;
  activityId: string;
}

/** Um plugin ligado ao host. */
export interface ExtensionConnection {
  readonly plugin: PluginIdentity;
  readonly peer: BridgePeer;
  /** Entrega um evento do Studio aos assinantes do plugin. */
  emit(name: StudioEventName, payload: unknown): void;
  /** Pede ao plugin que migre a `config` (§10.5); sem `migrateConfig` devolve a própria config. */
  migrateConfig(config: unknown, fromVersion: string): Promise<unknown>;
  runCommand(id: string, ...args: unknown[]): Promise<unknown>;
  renderPanel(id: string): Promise<void>;
  renderInspector(input: NodeInspectorInput & { activityId: string }): Promise<void>;
  disposeInspector(activityId: string): Promise<void>;
  /** Variáveis que mudaram no Preview (só chega a quem assinou). */
  notifyStateChanged(changes: VariableChange[]): void;
  close(): Promise<void>;
}

export interface ExtensionHost {
  connect(plugin: PluginIdentity, transport: BridgeTransport): ExtensionConnection;
  connections(): readonly ExtensionConnection[];
  /** Comandos registrados, `"<id do plugin>:<id do comando>"`. */
  commands(): readonly string[];
  panels(): readonly { pluginId: string; panelId: string }[];
  /** Inspetor próprio registrado para a atividade (`<namespace>.<atividade>` ou o id da atividade). */
  inspectorFor(activityId: string): { connection: ExtensionConnection; activityId: string } | null;
  /** Emite a todos os plugins que assinaram `name`. */
  emit(name: StudioEventName, payload: unknown): void;
  notifyStateChanged(changes: VariableChange[]): void;
  /** Executa `plugin:comando` (atalho do Studio) ou `comando` de um plugin só. */
  executeCommand(qualified: string, ...args: unknown[]): Promise<unknown>;
  dispose(): Promise<void>;
}

export function createExtensionHost(deps: ExtensionHostDeps, timeouts = { call: CALL_TIMEOUT_MS, command: COMMAND_TIMEOUT_MS }): ExtensionHost {
  const conns = new Set<ExtensionConnection>();
  const commandIndex = new Map<string, ExtensionConnection>();
  const panelIndex = new Map<string, ExtensionConnection>();
  const inspectorIndex = new Map<string, ExtensionConnection>();

  const host: ExtensionHost = {
    connect(plugin, transport) {
      const caps = editorCapabilities(plugin);
      const subs = new Map<string, StudioEventName>();
      const mine = { commands: new Set<string>(), panels: new Set<string>(), inspectors: new Set<string>(), state: false };
      const key = (id: string): string => `${plugin.id}:${id}`;
      /** `<namespace>.<atividade>` de uma atividade do próprio manifesto; qualquer outra é recusada. */
      const ownActivity = (id: string): string => {
        const local = id.startsWith(`${plugin.namespace}.`) ? id.slice(plugin.namespace.length + 1) : id;
        if (!plugin.activities?.includes(local)) throw new VNError('NOT_FOUND', `"${id}" não é uma atividade do plugin ${plugin.id}.`);
        return `${plugin.namespace}.${local}`;
      };

      /** Registros que o cliente não espera: a recusa vira aviso, senão o autor não fica sabendo. */
      const SILENT = new Set(['panels.register', 'commands.register', 'narrative.registerNodeInspector', 'events.subscribe', 'preview.subscribeState']);
      const handle = async (rawMethod: string, params: unknown[]): Promise<unknown> => {
        try {
          return await serve(rawMethod, params);
        } catch (e) {
          if (SILENT.has(rawMethod)) deps.notify(plugin.id, e instanceof Error ? e.message : String((e as { message?: unknown }).message), 'error');
          throw e;
        }
      };
      const serve = async (rawMethod: string, params: unknown[]): Promise<unknown> => {
        if (!Object.hasOwn(PLUGIN_METHODS, rawMethod)) throw new VNError('NOT_FOUND', `Método "${rawMethod}" não existe na bridge.`);
        const method = rawMethod as PluginMethod;
        const need = PLUGIN_METHODS[method] as string | null;
        if (need !== null && !caps.has(need)) throw denied(plugin.id, method, need);
        const str = (i: number): string => {
          if (typeof params[i] !== 'string') throw new VNError('INVALID_PATCH', `${method}: o parâmetro ${i + 1} deve ser texto.`);
          return params[i] as string;
        };
        const doc = (): ReturnType<DocumentStore['getState']>['doc'] => deps.store.getState().doc;
        switch (method) {
          case 'config.get': {
            const entry = (doc().plugins[plugin.id] ?? {}) as Record<string, unknown>;
            return clone(entry.config ?? {});
          }
          case 'config.set': {
            if (!doc().plugins[plugin.id]) throw new VNError('NOT_FOUND', `O plugin ${plugin.id} não está no projeto.`);
            const value = params[0];
            if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new VNError('INVALID_PATCH', 'config.set espera um objeto.');
            const issues = (await deps.validateConfig?.(plugin.id, value)) ?? [];
            if (issues.length) throw new VNError('INVALID_PATCH', `A config não segue o config_schema: ${issues.map((i) => `${i.path || '/'} ${i.message}`).join('; ')}`);
            const had = Object.hasOwn(doc().plugins[plugin.id] as object, 'config');
            deps.store.applyEdit([{ op: had ? 'replace' : 'add', path: `/plugins/${plugin.id}/config`, value: clone(params[0]) }], {
              label: lab('plugin_config', { plugin: plugin.id }),
              source: 'studio',
              autoTest: true,
            });
            return null;
          }
          case 'schemas.validate':
            // sem validador, "[]" diria que o dado é válido
            if (!deps.validate) throw new VNError('NOT_FOUND', 'Este Studio não valida dados para plugins.');
            return await deps.validate(plugin.id, str(0), params[1]);
          case 'panels.register':
            panelIndex.set(key(str(0)), conn);
            mine.panels.add(str(0));
            return null;
          case 'panels.unregister':
            panelIndex.delete(key(str(0)));
            mine.panels.delete(str(0));
            return null;
          case 'panels.reveal':
            if (!mine.panels.has(str(0))) throw new VNError('NOT_FOUND', `Painel "${str(0)}" não registrado.`);
            deps.revealPanel?.(plugin.id, str(0));
            return null;
          case 'commands.register':
            commandIndex.set(key(str(0)), conn);
            mine.commands.add(str(0));
            return null;
          case 'commands.unregister':
            commandIndex.delete(key(str(0)));
            mine.commands.delete(str(0));
            return null;
          case 'commands.execute': {
            // O plugin só executa os próprios comandos; atalhos entre plugins ficam para o Studio.
            if (!mine.commands.has(str(0))) throw new VNError('NOT_FOUND', `Comando "${str(0)}" não registrado por ${plugin.id}.`);
            return await conn.runCommand(str(0), ...((params[1] as unknown[]) ?? []));
          }
          case 'events.subscribe': {
            const name = str(0) as StudioEventName;
            const eventCap = EVENT_CAPABILITY[name];
            if (eventCap && !caps.has(eventCap)) throw denied(plugin.id, `events.on("${name}")`, eventCap);
            subs.set(str(1), name);
            return null;
          }
          case 'events.unsubscribe':
            subs.delete(str(0));
            return null;
          case 'assets.list': {
            const f = (params[0] ?? {}) as { type?: string; tag?: string };
            const out: AssetInfo[] = [];
            for (const [id, a] of Object.entries(doc().assets as Record<string, Record<string, unknown>>)) {
              const tags = Array.isArray(a.tags) ? (a.tags as string[]) : undefined;
              if (f.type && a.type !== f.type) continue;
              if (f.tag && !tags?.includes(f.tag)) continue;
              out.push({ id, type: a.type as AssetInfo['type'], ...(tags ? { tags } : {}) });
            }
            return out;
          }
          case 'assets.getUrl': {
            if (!deps.assetUrl) throw new VNError('NOT_FOUND', 'Este Studio não serve assets a plugins.');
            if (!Object.hasOwn(doc().assets, str(0))) throw new VNError('NOT_FOUND', `Asset "${str(0)}" não existe.`);
            return await deps.assetUrl(str(0));
          }
          case 'assets.import': {
            if (!deps.importAsset) throw new VNError('NOT_FOUND', 'Este Studio não importa assets de plugins.');
            const f = params[0] as { name: string; type: string; bytes: ArrayBuffer };
            const o = params[1] as { id: string; type: string };
            return await deps.importAsset({ name: f.name, mime: f.type, bytes: f.bytes }, o);
          }
          case 'narrative.getScene': {
            const scene = doc().scenes[str(0)];
            if (!scene) throw new VNError('NOT_FOUND', `Cena "${str(0)}" não existe.`);
            return clone(scene);
          }
          case 'narrative.listScenes':
            return summarize(doc().scenes, (params[0] as { chapter?: string } | undefined)?.chapter);
          case 'narrative.listVariables':
            return listVariables(deps.store);
          case 'narrative.getDocument':
            return deps.store.getDocument(typeof params[0] === 'string' ? params[0] : '', 'plugin');
          case 'narrative.applyEdit': {
            const edit = params[0] as ProjectEdit | undefined;
            if (!edit || !Array.isArray(edit.patch)) throw new VNError('INVALID_PATCH', 'applyEdit espera { patch: [...] }.');
            deps.store.applyEdit(edit.patch as JsonPatchOperation[] as Operation[], { label: edit.label ?? lab('plugin_edit', { plugin: plugin.id }), source: 'plugin' });
            return null;
          }
          case 'narrative.registerNodeInspector': {
            const full = ownActivity(str(0));
            inspectorIndex.set(full, conn);
            mine.inspectors.add(full);
            return null;
          }
          case 'narrative.unregisterNodeInspector': {
            const full = ownActivity(str(0));
            inspectorIndex.delete(full);
            mine.inspectors.delete(full);
            return null;
          }
          case 'notifications.show': {
            const level = params[1] === 'warning' || params[1] === 'error' ? params[1] : 'info';
            deps.notify(plugin.id, str(0), level);
            return null;
          }
          case 'preview.start': {
            const o = (params[0] ?? {}) as { scene?: string; node?: string; variables?: Record<string, unknown> };
            await deps.startPreview({ scene: o.scene, node: o.node, variables: o.variables });
            return null;
          }
          case 'preview.subscribeState':
            mine.state = true;
            return null;
          case 'preview.unsubscribeState':
            mine.state = false;
            return null;
        }
      };

      const peer: BridgePeer = new BridgePeer(transport, handle);
      const conn: ExtensionConnection = {
        plugin,
        peer,
        emit(name, payload) {
          for (const [sub, n] of subs) if (n === name) peer.notify('event.emit', sub, payload);
        },
        migrateConfig: (config, from) => peer.callWithTimeout(timeouts.call, 'lifecycle.migrateConfig', config, from),
        runCommand: (id, ...args) => peer.callWithTimeout(timeouts.command, 'command.run', id, args),
        renderPanel: async (id) => void (await peer.callWithTimeout(timeouts.call, 'panel.render', id)),
        renderInspector: async ({ activityId, ...input }) => void (await peer.callWithTimeout(timeouts.call, 'inspector.render', activityId, input)),
        disposeInspector: async (activityId) => void (await peer.callWithTimeout(timeouts.call, 'inspector.dispose', activityId)),
        notifyStateChanged: (changes) => {
          if (mine.state) peer.notify('preview.state', changes);
        },
        async close() {
          conns.delete(conn);
          for (const id of mine.commands) commandIndex.delete(key(id));
          for (const id of mine.panels) panelIndex.delete(key(id));
          for (const id of mine.inspectors) inspectorIndex.delete(id);
          try {
            await peer.callWithTimeout(timeouts.call, 'lifecycle.deactivate');
          } catch {
            /* o iframe já pode ter ido embora, ou a extensão não responde */
          } finally {
            peer.close();
          }
        },
      };
      conns.add(conn);
      return conn;
    },
    connections: () => [...conns],
    commands: () => [...commandIndex.keys()],
    panels: () => [...panelIndex.keys()].map((k) => ({ pluginId: k.slice(0, k.indexOf(':')), panelId: k.slice(k.indexOf(':') + 1) })),
    inspectorFor(activityId) {
      const connection = inspectorIndex.get(activityId);
      if (!connection) return null;
      return { connection, activityId: activityId.slice(connection.plugin.namespace.length + 1) };
    },
    emit(name, payload) {
      for (const c of conns) c.emit(name, payload);
    },
    notifyStateChanged(changes) {
      for (const c of conns) c.notifyStateChanged(changes);
    },
    async executeCommand(qualified, ...args) {
      let conn = commandIndex.get(qualified);
      let id = qualified.slice(qualified.indexOf(':') + 1);
      if (!conn) {
        const hits = [...commandIndex].filter(([k]) => k.slice(k.indexOf(':') + 1) === qualified);
        if (hits.length !== 1) throw new VNError('NOT_FOUND', `Comando "${qualified}" ${hits.length ? 'é ambíguo' : 'não existe'}.`);
        conn = hits[0]![1];
        id = qualified;
      }
      return conn.runCommand(id, ...args);
    },
    async dispose() {
      await Promise.all([...conns].map((c) => c.close()));
    },
  };
  return host;
}
