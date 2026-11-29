/**
 * `@vnstudio/editor-sdk/testing`: ajudantes para testar uma Editor Extension sem o Studio.
 *
 * `createTestHost` liga o módulo do plugin a um Studio de mentira pela mesma bridge de produção
 * (mensagens clonadas, resposta assíncrona), e deixa o teste ver os pedidos e responder a eles.
 */
import { BridgePeer, createLoopback } from './bridge';
import { connectExtension } from './client';
import type { EditorExtensionModule, PluginContext } from './types';

export interface TestHost {
  ctx: PluginContext;
  /** Chamadas recebidas do plugin, na ordem. */
  calls: { method: string; params: unknown[] }[];
  /** Dispara um evento do Studio para os assinantes do plugin. */
  emit(name: string, payload: unknown): Promise<void>;
  /** Pede ao plugin que rode um comando registrado por ele. */
  runCommand(id: string, ...args: unknown[]): Promise<unknown>;
  close(): void;
}

export interface TestHostOptions {
  pluginId?: string;
  namespace?: string;
  /** Resposta a cada método da bridge; o padrão devolve `null`. */
  handlers?: Record<string, (...params: unknown[]) => unknown>;
}

export async function createTestHost(module: EditorExtensionModule, options: TestHostOptions = {}): Promise<TestHost> {
  const [pluginSide, hostSide] = createLoopback();
  const calls: TestHost['calls'] = [];
  const subs = new Map<string, string>();
  const host = new BridgePeer(hostSide, (method, params) => {
    calls.push({ method, params });
    if (method === 'events.subscribe') subs.set(params[1] as string, params[0] as string);
    if (method === 'events.unsubscribe') subs.delete(params[0] as string);
    return options.handlers?.[method]?.(...params) ?? null;
  });
  const { ctx, peer } = await connectExtension(pluginSide, module, {
    pluginId: options.pluginId ?? 'test.plugin',
    namespace: options.namespace ?? 'test',
    createElement: () => document.createElement('div'),
  });
  const settle = () => new Promise<void>((r) => setTimeout(r, 0));
  return {
    ctx,
    calls,
    async emit(name, payload) {
      for (const [sub, n] of subs) if (n === name) host.notify('event.emit', sub, payload);
      await settle();
    },
    runCommand: (id, ...args) => host.call('command.run', id, args),
    close() {
      peer.close();
      host.close();
    },
  };
}
