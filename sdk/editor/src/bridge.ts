/**
 * API Bridge (Plugin SDK §10.1): protocolo `postMessage` entre o iframe do plugin e o Studio.
 *
 * Os dois lados falam RPC simétrico: `req` (com `id`), `res` (com o mesmo `id`) e `evt` (sem resposta).
 * O Studio confere a permissão efetiva em cada `req` que chega; o plugin só vê erros `VNError`.
 */
import type { VNError } from './types';

export const BRIDGE_VERSION = 1;

export type BridgeMessage =
  | { vn: typeof BRIDGE_VERSION; t: 'req'; id: number; method: string; params: unknown[] }
  | { vn: typeof BRIDGE_VERSION; t: 'res'; id: number; ok: true; result: unknown }
  | { vn: typeof BRIDGE_VERSION; t: 'res'; id: number; ok: false; error: VNError }
  | { vn: typeof BRIDGE_VERSION; t: 'evt'; method: string; params: unknown[] };

export interface BridgeTransport {
  post(message: BridgeMessage): void;
  /** Registra o ouvinte das mensagens do outro lado; devolve a função que o remove. */
  listen(cb: (message: unknown) => void): () => void;
}

/** Plugin → Studio. A permissão de cada método é a capacidade de editor do §4.2 (`null`: nenhuma). */
export const PLUGIN_METHODS = {
  'config.get': null,
  'config.set': null,
  'schemas.validate': null,
  'panels.register': 'panels',
  'panels.unregister': 'panels',
  'panels.reveal': 'panels',
  'commands.register': 'commands',
  'commands.unregister': 'commands',
  'commands.execute': 'commands',
  'events.subscribe': null,
  'events.unsubscribe': null,
  'assets.list': 'assets.read',
  'assets.getUrl': 'assets.read',
  'assets.import': 'assets.write',
  'narrative.getScene': 'project.read',
  'narrative.listScenes': 'project.read',
  'narrative.listVariables': 'project.read',
  'narrative.getDocument': 'project.read',
  'narrative.applyEdit': 'project.write',
  'narrative.registerNodeInspector': 'node_inspector',
  'narrative.unregisterNodeInspector': 'node_inspector',
  'notifications.show': 'notifications',
  'preview.start': 'preview',
  'preview.subscribeState': 'preview',
  'preview.unsubscribeState': 'preview',
} as const satisfies Record<string, string | null>;

export type PluginMethod = keyof typeof PLUGIN_METHODS;

/** Eventos do Studio que exigem uma capacidade para serem assinados (o resto é livre). */
export const EVENT_CAPABILITY: Partial<Record<string, string>> = {
  'preview.started': 'preview',
  'preview.stopped': 'preview',
};

/** Studio → plugin. */
export type HostMethod =
  | 'lifecycle.migrateConfig'
  | 'lifecycle.deactivate'
  | 'command.run'
  | 'panel.render'
  | 'panel.dispose'
  | 'inspector.render'
  | 'inspector.dispose'
  | 'event.emit'
  | 'preview.state';

export function isBridgeMessage(m: unknown): m is BridgeMessage {
  if (typeof m !== 'object' || m === null) return false;
  const o = m as Record<string, unknown>;
  if (o.vn !== BRIDGE_VERSION) return false;
  if (o.t === 'req') return typeof o.id === 'number' && typeof o.method === 'string' && Array.isArray(o.params);
  if (o.t === 'res') return typeof o.id === 'number' && typeof o.ok === 'boolean';
  if (o.t === 'evt') return typeof o.method === 'string' && Array.isArray(o.params);
  return false;
}

/** Converte qualquer coisa lançada em `VNError` (a bridge só atravessa `{ code, message }`). */
export function toVNError(e: unknown): VNError {
  if (typeof e === 'object' && e !== null) {
    const o = e as { code?: unknown; message?: unknown };
    return { code: typeof o.code === 'string' ? o.code : 'INTERNAL', message: typeof o.message === 'string' ? o.message : String(e) };
  }
  return { code: 'INTERNAL', message: String(e) };
}

export class BridgeError extends Error implements VNError {
  readonly code: string;
  constructor(error: VNError) {
    super(error.message);
    this.name = 'VNError';
    this.code = error.code;
  }
}

export type RequestHandler = (method: string, params: unknown[]) => unknown | Promise<unknown>;

/** Ponta do RPC. `call` espera a resposta; `notify` não espera. */
export class BridgePeer {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();
  private readonly stop: () => void;

  constructor(
    private readonly transport: BridgeTransport,
    private readonly handler: RequestHandler,
    private readonly onEvent: (method: string, params: unknown[]) => void = () => {},
  ) {
    this.stop = transport.listen((raw) => {
      if (!isBridgeMessage(raw)) return;
      if (raw.t === 'res') {
        const p = this.pending.get(raw.id);
        if (!p) return;
        this.pending.delete(raw.id);
        if (raw.ok) p.resolve(raw.result);
        else p.reject(new BridgeError(raw.error));
      } else if (raw.t === 'evt') {
        this.onEvent(raw.method, raw.params);
      } else {
        void this.answer(raw.id, raw.method, raw.params);
      }
    });
  }

  private async answer(id: number, method: string, params: unknown[]): Promise<void> {
    try {
      const result = await this.handler(method, params);
      this.transport.post({ vn: BRIDGE_VERSION, t: 'res', id, ok: true, result: result === undefined ? null : result });
    } catch (e) {
      this.transport.post({ vn: BRIDGE_VERSION, t: 'res', id, ok: false, error: toVNError(e) });
    }
  }

  call<T = unknown>(method: string, ...params: unknown[]): Promise<T> {
    return this.send<T>(method, params);
  }

  /** `call` que desiste depois de `ms` sem resposta, com `VNError { code: "TIMEOUT" }`. */
  callWithTimeout<T = unknown>(ms: number, method: string, ...params: unknown[]): Promise<T> {
    return this.send<T>(method, params, ms);
  }

  private send<T>(method: string, params: unknown[], timeoutMs?: number): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id);
              reject(new BridgeError({ code: 'TIMEOUT', message: `A extensão não respondeu a ${method} em ${timeoutMs} ms.` }));
            }, timeoutMs);
      const done = <A>(settle: (a: A) => void) => (a: A): void => {
        clearTimeout(timer);
        settle(a);
      };
      this.pending.set(id, { resolve: done(resolve as (v: unknown) => void), reject: done(reject) });
      try {
        this.transport.post({ vn: BRIDGE_VERSION, t: 'req', id, method, params });
      } catch (e) {
        this.pending.delete(id);
        done(reject)(e);
      }
    });
  }

  notify(method: string, ...params: unknown[]): void {
    this.transport.post({ vn: BRIDGE_VERSION, t: 'evt', method, params });
  }

  close(): void {
    this.stop();
    for (const p of this.pending.values()) p.reject(new BridgeError({ code: 'CLOSED', message: 'A bridge foi fechada.' }));
    this.pending.clear();
  }
}

/** Par de transportes ligados um ao outro na memória (testes e o `@vnstudio/editor-sdk/testing`). */
export function createLoopback(): [BridgeTransport, BridgeTransport] {
  const a = new Set<(m: unknown) => void>();
  const b = new Set<(m: unknown) => void>();
  const make = (mine: Set<(m: unknown) => void>, theirs: Set<(m: unknown) => void>): BridgeTransport => ({
    post: (m) => {
      const copy = structuredClone(m);
      queueMicrotask(() => theirs.forEach((cb) => cb(copy)));
    },
    listen: (cb) => {
      mine.add(cb);
      return () => mine.delete(cb);
    },
  });
  return [make(a, b), make(b, a)];
}
