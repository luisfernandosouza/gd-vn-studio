import type { PluginManifest } from '@vnstudio/plugin-schema';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import clientSource from 'virtual:vn-extension-client';
import { VNError, type DocumentStore } from '../document';
import { useT } from '../i18n';
import type { BridgeTransport } from '../../../sdk/editor/src/bridge';
import { readEditorSource } from '../plugin-manager/editor-source';
import type { PluginManagerIo } from '../plugin-manager/io';
import { listInstalled } from '../plugin-manager/manage';
import { usePluginRevision } from '../plugin-manager/revision';
import { useSelectionInfo } from '../navigation/selection-info';
import { nativePluginIo } from '../plugin-manager/native-io';
import type { ProjectFs } from '../project-manager/fs';
import { Notice } from '../ui';
import { testFrom } from '../../preview/test-from';
import { usePreviewStore } from '../../preview/store';
import { lab } from '../document/label';
import { readPendingMigrations, removePendingMigration } from '../plugin-manager/pending-migrations';
import { projectDeps } from './deps';
import { createExtensionHost, type ExtensionHost, type PluginIdentity } from './host';
import { mountExtensionFrame, type ExtensionStatus } from './iframe';
import './extensions.css';

/** Um plugin com Editor Extension, no estado em que o Studio o encontrou. */
export interface ExtensionItem {
  pluginId: string;
  name: string;
  status: ExtensionStatus | 'unavailable';
  detail?: string;
}

/** Como o iframe é criado: trocado nos testes por um transporte falso, porque o jsdom não executa o `srcdoc`. */
export type MountFrame = (container: HTMLElement, boot: { pluginId: string; namespace: string; clientSource: string; pluginSource: string }, onStatus: (s: ExtensionStatus, detail?: string) => void) => { transport: BridgeTransport; dispose(): void };

export interface ExtensionsDockProps {
  store: DocumentStore;
  fs: ProjectFs;
  root: string;
  manifests: ReadonlyMap<string, PluginManifest>;
  /** Pede ao app para abrir esta doca (quando um plugin mostra o painel dele). */
  onReveal?: () => void;
  /** Só para teste. */
  io?: PluginManagerIo;
  mount?: MountFrame;
}

const declaredOf = (m: PluginManifest | undefined): string[] => ((m?.capabilities as { editor?: string[] } | undefined)?.editor ?? []).map(String);

/**
 * Doca "Extensões" (F4.3, #309; Plugin SDK §10): monta cada Editor Extension num iframe sandbox, liga a bridge ao
 * `DocumentStore` e mostra os comandos e painéis que os plugins registram. Só roda plugin ativo, confirmado nesta máquina
 * e com a capacidade de editor concedida no projeto (a permissão efetiva é conferida de novo a cada chamada, no host).
 */
export function ExtensionsDock({ store, fs, root, manifests, onReveal, io: ioProp, mount }: ExtensionsDockProps) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const [items, setItems] = useState<ExtensionItem[]>([]);
  const [host, setHost] = useState<ExtensionHost | null>(null);
  const [version, setVersion] = useState(0);
  const [messages, setMessages] = useState<{ id: number; text: string; tone: 'info' | 'warning' | 'error' }[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const frames = useRef<HTMLDivElement>(null);
  const onRevealRef = useRef(onReveal);
  useEffect(() => {
    onRevealRef.current = onReveal;
  });
  // O que muda a lista de extensões a montar: quem está no projeto, de onde vem, se está ativo e o que foi concedido.
  const signature = useMemo(
    () => JSON.stringify([...manifests.keys()].sort().map((id) => [id, doc.plugins[id], declaredOf(manifests.get(id))])),
    [manifests, doc.plugins],
  );

  // A confiança desta máquina e o pacote no cache não estão no documento: confirmar o plugin tem de iniciar a extensão (#401).
  const revision = usePluginRevision((s) => s.revision);

  useEffect(() => {
    const container = frames.current;
    if (!container) return;
    let alive = true;
    const disposers: (() => void)[] = [];
    let created: ExtensionHost | null = null;
    let seq = 0;
    const names = new Map<string, string>();
    const say = (pluginId: string, text: string, tone: 'info' | 'warning' | 'error'): void =>
      setMessages((m) => [...m.slice(-4), { id: ++seq, text: t('studio/ext/message', { name: names.get(pluginId) ?? pluginId, message: text }), tone }]);
    const mountFrame: MountFrame = mount ?? ((c, boot, onStatus) => mountExtensionFrame(c, boot, onStatus));
    /** `migrateConfig` (§10.5): depois das migrações declarativas, quando a versão nova está rodando. */
    const migrate = async (pluginId: string): Promise<void> => {
      const conn = created?.connections().find((c) => c.plugin.id === pluginId);
      if (!conn) return;
      try {
        const from = (await readPendingMigrations(fs, root))[pluginId];
        if (!from) return;
        const old = (store.getState().doc.plugins[pluginId] as { config?: unknown } | undefined)?.config ?? {};
        const next = await conn.migrateConfig(old, from);
        if (JSON.stringify(next) === JSON.stringify(old)) return await removePendingMigration(fs, root, pluginId);
        const io = ioProp ?? (await nativePluginIo(fs));
        const issues = await projectDeps({ store, io, root, manifests }).validateConfig(pluginId, next);
        if (issues.length || typeof next !== 'object' || next === null || Array.isArray(next)) {
          throw new Error(issues.map((i) => `${i.path || '/'} ${i.message}`).join('; ') || 'migrateConfig não devolveu um objeto');
        }
        const has = Object.hasOwn(store.getState().doc.plugins[pluginId] as object, 'config');
        store.applyEdit([{ op: has ? 'replace' : 'add', path: `/plugins/${pluginId}/config`, value: next }], { label: lab('plugin_config', { id: pluginId }), autoTest: true });
        await store.flush();
        await removePendingMigration(fs, root, pluginId);
      } catch (e) {
        say(pluginId, e instanceof Error ? e.message : String(e), 'error');
      }
    };
    void (async () => {
      const io = ioProp ?? (await nativePluginIo(fs));
      const installed = await listInstalled(io, root, store.getState().doc);
      if (!alive) return;
      const next: ExtensionItem[] = [];
      const h = createExtensionHost({
        ...projectDeps({ store, io, root, manifests }),
        store,
        notify: say,
        startPreview: async (params) => {
          const scene = params.scene ?? Object.keys(store.getState().doc.scenes)[0];
          if (!scene) throw new VNError('NOT_FOUND', 'O projeto não tem cenas para testar.');
          const r = await testFrom({ scene, node: params.node ?? null });
          if (r.result !== 'started') throw new VNError('NOT_FOUND', r.detail ?? `Preview: ${r.result}`);
        },
        revealPanel: (pluginId) => {
          setShown(pluginId);
          onRevealRef.current?.();
        },
      });
      created = h;
      for (const p of installed) {
        const manifest = manifests.get(p.id);
        const declared = declaredOf(manifest);
        if (!manifest || declared.length === 0) continue;
        names.set(p.id, p.name);
        const entry = store.getState().doc.plugins[p.id] as { source?: string; grants?: { capabilities?: string[] } } | undefined;
        const granted = (entry?.grants?.capabilities ?? []).filter((c) => c.startsWith('editor:'));
        const item: ExtensionItem = { pluginId: p.id, name: p.name, status: 'loading' };
        next.push(item);
        // plugin desligado, sem confirmação nesta máquina ou sem capacidade de editor concedida: não executa
        const source = p.enabled && p.trusted && granted.length > 0 ? await readEditorSource(io, root, p.id, entry) : undefined;
        if (!alive) return;
        if (!source) {
          item.status = 'unavailable';
          continue;
        }
        const wrapper = container.ownerDocument.createElement('div');
        wrapper.className = 'ext-frame';
        wrapper.dataset.plugin = p.id;
        container.appendChild(wrapper);
        const activities = ((manifest.activities ?? []) as { id?: unknown }[]).map((a) => String(a.id));
        const identity: PluginIdentity = { id: p.id, namespace: p.namespace || String(manifest.namespace), declared, granted, activities };
        const link: { conn?: ReturnType<ExtensionHost['connect']> } = {};
        const mounted = mountFrame(wrapper, { pluginId: p.id, namespace: identity.namespace, clientSource, pluginSource: source }, (status, detail) => {
          setItems((cur) => cur.map((x) => (x.pluginId === p.id ? { ...x, status, ...(detail ? { detail } : {}) } : x)));
          if (status !== 'ready') return;
          setVersion((v) => v + 1);
          link.conn?.emit('project.opened', {});
          void migrate(p.id);
        });
        const connected = h.connect(identity, mounted.transport);
        link.conn = connected;
        disposers.push(() => {
          void connected.close();
          mounted.dispose();
          wrapper.remove();
        });
      }
      setItems(next);
      setHost(h);
    })();
    return () => {
      alive = false;
      for (const d of disposers) d();
      void created?.dispose();
      setHost(null);
      setItems([]);
    };
  }, [signature, revision, store, fs, root, manifests, ioProp, mount, t]);

  // `node.selected` (SDK §10.3): o passo aberto no editor de cenas; quem acabou de iniciar recebe o que já estava selecionado
  const selection = useSelectionInfo((s) => s.info);
  const scene = selection?.sceneId;
  const node = selection?.step?.id;
  const type = selection?.step?.type;
  useEffect(() => {
    if (host && scene && node) host.emit('node.selected', { scene, node, type });
  }, [host, version, scene, node, type]);

  useEffect(() => {
    if (host && scene) host.emit('scene.selected', { scene });
  }, [host, version, scene]);
  useEffect(() => {
    if (host) host.emit('selection.changed', scene ? { scene, ...(node ? { node } : {}) } : {});
  }, [host, version, scene, node]);

  // `project.saved`: cada vez que o documento termina de ir para o disco
  useEffect(() => {
    if (!host) return;
    return store.subscribe((s, prev) => {
      if (s.saveStatus === 'saved' && prev.saveStatus !== 'saved') host.emit('project.saved', {});
    });
  }, [host, store]);

  // `preview.started` e `preview.stopped`: pelo estado da sessão aberta no Preview
  const session = usePreviewStore((s) => s.session);
  useEffect(() => {
    if (!host || !session) return;
    let was = false;
    const check = (): void => {
      const run = session.getSnapshot().runState;
      const running = run === 'RUNNING' || run === 'PAUSED';
      if (running !== was) host.emit(running ? 'preview.started' : 'preview.stopped', {});
      was = running;
    };
    check();
    const stop = session.subscribe(check);
    return () => {
      stop();
      if (was) host.emit('preview.stopped', {});
    };
  }, [host, session]);

  // `preview.onStateChanged` (§10.3): as mudanças que o runtime do Preview notifica
  useEffect(() => {
    if (!host || !session) return;
    return session.onStateChanged((changes) => host.notifyStateChanged(changes));
  }, [host, session]);

  // Inspetor próprio (§10.3): no passo de atividade selecionado, o plugin desenha o dele na doca.
  const activity = useStore(store, (s) => {
    if (!scene || !node) return undefined;
    const found = (s.doc.scenes[scene] as { nodes?: { id?: string; activity?: string }[] } | undefined)?.nodes?.find((n) => n.id === node);
    return found?.activity;
  });
  useEffect(() => {
    if (!host || !scene || !node || !activity) return;
    const hit = host.inspectorFor(activity);
    if (!hit) return;
    const value = (store.getState().doc.scenes[scene] as { nodes?: { id?: string }[] }).nodes?.find((n) => n.id === node);
    hit.connection
      .renderInspector({ activityId: hit.activityId, scene, node, value })
      .then(() => setShown(hit.connection.plugin.id))
      .catch((e: unknown) => setMessages((m) => [...m.slice(-4), { id: Date.now(), text: e instanceof Error ? e.message : String(e), tone: 'error' }]));
    return () => void hit.connection.disposeInspector(hit.activityId).catch(() => undefined);
  }, [host, version, scene, node, activity, store]);

  // painéis e comandos que os plugins registraram (a lista muda quando um plugin termina de ativar)
  const commands = host && version >= 0 ? host.commands() : [];
  const panels = host && version >= 0 ? host.panels() : [];
  const run = (id: string): void => {
    host?.executeCommand(id).catch((e: unknown) => setMessages((m) => [...m.slice(-4), { id: Date.now(), text: e instanceof Error ? e.message : String(e), tone: 'error' }]));
  };
  const showPanel = (pluginId: string, panelId: string): void => {
    setShown(pluginId);
    const conn = host?.connections().find((c) => c.plugin.id === pluginId);
    conn?.renderPanel(panelId).catch((e: unknown) => setMessages((m) => [...m.slice(-4), { id: Date.now(), text: e instanceof Error ? e.message : String(e), tone: 'error' }]));
  };
  useEffect(() => {
    // só o iframe do painel escolhido aparece; os outros continuam rodando escondidos
    frames.current?.querySelectorAll<HTMLElement>('.ext-frame').forEach((el) => {
      el.hidden = el.dataset.plugin !== shown;
    });
  }, [shown, items]);

  return (
    <section className="ext-dock" aria-label={t('studio/ext/title')}>
      <h3>{t('studio/ext/title')}</h3>
      {messages.map((m) => (
        <Notice key={m.id} tone={m.tone === 'info' ? 'info' : m.tone} closeLabel={t('studio/scene/err/close')} onClose={() => setMessages((cur) => cur.filter((x) => x.id !== m.id))}>
          <p>{m.text}</p>
        </Notice>
      ))}
      {items.length === 0 ? (
        <p>{t('studio/ext/none')}</p>
      ) : (
        <ul className="ext-list">
          {items.map((i) => (
            <li key={i.pluginId} data-extension={i.pluginId} data-status={i.status}>
              <strong>{i.name}</strong> <span>{t(`studio/ext/status_${i.status}`)}</span>
              {i.detail && <code> {i.detail}</code>}
            </li>
          ))}
        </ul>
      )}
      {commands.length > 0 && (
        <div className="ext-commands" role="group" aria-label={t('studio/ext/commands')}>
          {commands.map((c) => (
            <button key={c} type="button" onClick={() => run(c)}>
              {t('studio/ext/run', { id: c.slice(c.indexOf(':') + 1) })}
            </button>
          ))}
        </div>
      )}
      {panels.length > 0 && (
        <div className="ext-panels" role="group" aria-label={t('studio/ext/panels')}>
          {panels.map((p) => (
            <button key={`${p.pluginId}:${p.panelId}`} type="button" aria-pressed={shown === p.pluginId} onClick={() => showPanel(p.pluginId, p.panelId)}>
              {t('studio/ext/show_panel', { id: p.panelId })}
            </button>
          ))}
        </div>
      )}
      <div ref={frames} className="ext-frames" />
    </section>
  );
}
