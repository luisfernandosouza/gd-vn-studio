/**
 * Lado do plugin da bridge: monta o `PluginContext` (§10.3) sobre um `BridgeTransport`.
 * Roda dentro do iframe do plugin; tudo o que atravessa a bridge é cópia estruturada.
 */
import { BridgePeer, type BridgeTransport } from './bridge';
import { SDK_VERSION } from './version';
import type {
  Disposable,
  EditorExtensionModule,
  NodeInspector,
  PanelView,
  PluginContext,
  StudioEventName,
  VariableChange,
} from './types';

export interface ClientInit {
  pluginId: string;
  namespace: string;
  /** Onde os painéis e inspetores se desenham; o padrão é `document.body`. */
  createElement?: () => HTMLElement;
}

/** UUIDv7 (RFC 9562): 48 bits de milissegundos e o resto aleatório. */
export function newEntityId(now: number = Date.now()): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let t = now;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = ((b[6] as number) & 0x0f) | 0x70;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface ConnectedExtension {
  peer: BridgePeer;
  ctx: PluginContext;
}

/** Liga o módulo do plugin à bridge e chama `activate`. */
export async function connectExtension(transport: BridgeTransport, module: EditorExtensionModule, init: ClientInit): Promise<ConnectedExtension> {
  const commands = new Map<string, (...args: unknown[]) => unknown>();
  const panels = new Map<string, PanelView>();
  const inspectors = new Map<string, NodeInspector>();
  const listeners = new Map<string, { name: string; cb: (payload: unknown) => void }>();
  const stateListeners = new Set<(c: VariableChange[]) => void>();
  const cleanups = new Map<string, () => void>();
  let nextSub = 1;
  const mount = init.createElement ?? (() => document.body.appendChild(document.createElement('div')));
  const mounted = new Map<string, HTMLElement>();
  /** Desfaz o que o painel ou inspetor desenhou e tira o elemento dele da página. */
  const unmount = (key: string): void => {
    cleanups.get(key)?.();
    cleanups.delete(key);
    mounted.get(key)?.remove?.();
    mounted.delete(key);
  };
  const draw = (key: string, render: (el: HTMLElement) => void | (() => void)): void => {
    unmount(key);
    const el = mount();
    mounted.set(key, el);
    const out = render(el);
    if (typeof out === 'function') cleanups.set(key, out);
  };

  const peer: BridgePeer = new BridgePeer(
    transport,
    async (method, params) => {
      switch (method) {
        case 'command.run': {
          const [id, args] = params as [string, unknown[]];
          const run = commands.get(id);
          if (!run) throw { code: 'NOT_FOUND', message: `Comando "${id}" não registrado.` };
          return await run(...(args ?? []));
        }
        case 'panel.render': {
          const [id] = params as [string];
          const view = panels.get(id);
          if (!view) throw { code: 'NOT_FOUND', message: `Painel "${id}" não registrado.` };
          draw(`panel:${id}`, (el) => view.render(el));
          return null;
        }
        case 'panel.dispose':
        case 'inspector.dispose': {
          const key = `${method === 'panel.dispose' ? 'panel' : 'inspector'}:${(params as [string])[0]}`;
          unmount(key);
          return null;
        }
        case 'inspector.render': {
          const [activityId, input] = params as [string, Parameters<NodeInspector['render']>[1]];
          const inspector = inspectors.get(activityId);
          if (!inspector) throw { code: 'NOT_FOUND', message: `Inspetor de "${activityId}" não registrado.` };
          draw(`inspector:${activityId}`, (el) => inspector.render(el, input));
          return null;
        }
        case 'lifecycle.migrateConfig': {
          const [config, from] = params as [unknown, string];
          return module.migrateConfig ? module.migrateConfig(config, from) : config;
        }
        case 'lifecycle.deactivate':
          for (const c of cleanups.values()) c();
          cleanups.clear();
          await module.deactivate?.();
          return null;
        default:
          throw { code: 'NOT_FOUND', message: `Método "${method}" desconhecido.` };
      }
    },
    (method, params) => {
      if (method === 'event.emit') {
        const [sub, payload] = params as [string, unknown];
        listeners.get(sub)?.cb(payload);
      } else if (method === 'preview.state') {
        for (const cb of stateListeners) cb(params[0] as VariableChange[]);
      }
    },
  );

  const disposable = (fn: () => void): Disposable => {
    let done = false;
    return { dispose: () => { if (!done) { done = true; fn(); } } };
  };
  const quiet = (p: Promise<unknown>): void => void p.catch(() => {});

  const ctx: PluginContext = {
    pluginId: init.pluginId,
    namespace: init.namespace,
    sdkVersion: SDK_VERSION,
    ids: { newEntityId: () => newEntityId() },
    config: {
      get: () => peer.call('config.get'),
      set: async (value) => void (await peer.call('config.set', value)),
    },
    panels: {
      register(id, view) {
        panels.set(id, view);
        // O registro vai à frente: se a permissão falhar, o erro chega no `reveal`/`activate` seguinte.
        const ack = peer.call('panels.register', id);
        quiet(ack);
        return disposable(() => {
          panels.delete(id);
          quiet(peer.call('panels.unregister', id));
        });
      },
      reveal: async (id) => void (await peer.call('panels.reveal', id)),
    },
    commands: {
      register(id, run) {
        commands.set(id, run);
        quiet(peer.call('commands.register', id));
        return disposable(() => {
          commands.delete(id);
          quiet(peer.call('commands.unregister', id));
        });
      },
      execute: (id, ...args) => peer.call('commands.execute', id, args),
    },
    events: {
      on(name: StudioEventName, cb) {
        const sub = `s${nextSub++}`;
        listeners.set(sub, { name, cb });
        quiet(peer.call('events.subscribe', name, sub));
        return disposable(() => {
          listeners.delete(sub);
          quiet(peer.call('events.unsubscribe', sub));
        });
      },
    },
    schemas: { validate: (ref, data) => peer.call('schemas.validate', ref, data) },
    assets: {
      list: (filter) => peer.call('assets.list', filter ?? {}),
      getUrl: (id) => peer.call('assets.getUrl', id),
      async import(file, opts) {
        return peer.call('assets.import', { name: file.name, type: file.type, bytes: await file.arrayBuffer() }, opts);
      },
    },
    narrative: {
      getScene: (id) => peer.call('narrative.getScene', id),
      listScenes: (filter) => peer.call('narrative.listScenes', filter ?? {}),
      listVariables: () => peer.call('narrative.listVariables'),
      getDocument: (pointer) => peer.call('narrative.getDocument', pointer ?? ''),
      applyEdit: async (edit) => void (await peer.call('narrative.applyEdit', edit)),
      registerNodeInspector(id, inspector) {
        const activityId = id.startsWith(`${init.namespace}.`) ? id.slice(init.namespace.length + 1) : id;
        inspectors.set(activityId, inspector);
        quiet(peer.call('narrative.registerNodeInspector', activityId));
        return disposable(() => {
          inspectors.delete(activityId);
          quiet(peer.call('narrative.unregisterNodeInspector', activityId));
        });
      },
    },
    notifications: { show: (msg, level = 'info') => quiet(peer.call('notifications.show', msg, level)) },
    preview: {
      start: async (opts) => void (await peer.call('preview.start', opts)),
      onStateChanged(cb) {
        const first = stateListeners.size === 0;
        stateListeners.add(cb);
        if (first) quiet(peer.call('preview.subscribeState'));
        return disposable(() => {
          stateListeners.delete(cb);
          if (stateListeners.size === 0) quiet(peer.call('preview.unsubscribeState'));
        });
      },
    },
  };

  await module.activate(ctx);
  return { peer, ctx };
}
