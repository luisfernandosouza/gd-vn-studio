import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useT } from '../src/i18n';
import type { ProjectFs } from '../src/project-manager/fs';
import type { PreviewTransport } from './client';
import { closePreviewProject, closePreviewWindow, packPreviewPlugin, openPreviewProject, openPreviewWindow, previewWindowRunning, runtimeAvailable, windowAvailable } from './native';
import { usePreviewPreferences } from './preferences';
import { readProjectInput } from './project-input';
import { isTauri } from '@tauri-apps/api/core';
import type { LogicalDocument } from '../src/document';
import type { PluginManagerIo } from '../src/plugin-manager/io';
import { nativePluginIo } from '../src/plugin-manager/native-io';
import { joinPath } from '../src/project-manager/fs';
import { buildPluginPacks, collectPreviewPlugins, type PackPlugin } from './plugin-packs';
import { PreviewSession } from './session';
import { usePreviewStore } from './store';
import { IframeTransport, doubleTransport } from './transport';
import { detectPlatform, previewUrls, windowUrls, type PreviewUrls } from './urls';
import { WindowTransport } from './window-transport';
import './preview-panel.css';

export interface PreviewPanelProps {
  fs: ProjectFs;
  root: string;
  /** Transporte do runtime. Padrão: o runtime Web no iframe se estiver embutido, senão o dublê (M0-09). */
  createTransport?: (frameHost: HTMLElement) => Promise<{ transport: PreviewTransport; kind: 'runtime' | 'double' }>;
  /** Padrão: a preferência "Manter saves do Preview". */
  keepSaves?: boolean;
  /** Abre o runtime nativo (PP §1.2). Padrão: o Godot embutido, pela porta e token que o Studio escolhe. */
  createWindow?: (opts: { keepSaves: boolean; remoteDebug: boolean; debugPort: number }) => Promise<{ transport: PreviewTransport; urls: PreviewUrls; token: string }>;
  /** O runtime nativo está disponível? Padrão: pergunta ao processo nativo. */
  windowReady?: () => Promise<boolean>;
  /** Como ler e empacotar os plugins do projeto (PP §1.3). Padrão: o app; fora dele, o Preview fica sem eles. */
  pluginHost?: { io: PluginManagerIo; pack: PackPlugin };
}

async function defaultWindow(root: string, opts: { keepSaves: boolean; remoteDebug: boolean; debugPort: number }) {
  const opened = await openPreviewWindow({ root, keepSaves: opts.keepSaves, remoteDebug: opts.remoteDebug, debugPort: opts.debugPort });
  const transport = new WindowTransport({ port: opened.port, alive: previewWindowRunning });
  return { transport, urls: windowUrls(root), token: opened.token };
}

async function defaultTransport(host: HTMLElement, urls: ReturnType<typeof previewUrls>, frameTitle: string): Promise<{ transport: PreviewTransport; kind: 'runtime' | 'double' }> {
  if (!(await runtimeAvailable())) return { transport: doubleTransport(), kind: 'double' };
  const frame = document.createElement('iframe');
  frame.title = frameTitle;
  frame.className = 'preview-frame';
  const transport = new IframeTransport(frame);
  frame.src = urls.runtimePage;
  host.appendChild(frame);
  return { transport, kind: 'runtime' };
}

/** Painel do Preview (M6-10): barra com os controles e o modo stream, e a página do runtime ao lado do editor. */
export function PreviewPanel({ fs, root, createTransport, keepSaves: keepSavesProp, createWindow, windowReady = windowAvailable, pluginHost }: PreviewPanelProps) {
  const t = useT();
  const session = usePreviewStore((s) => s.session);
  const setSession = usePreviewStore((s) => s.setSession);
  const frameHost = useRef<HTMLDivElement>(null);
  // O mapa do `vnpreview` é compartilhado com as miniaturas de mídia (F2.1): o painel só solta o que abriu.
  const projectMapHeld = useRef(false);
  const releaseProjectMap = useCallback(() => {
    if (!projectMapHeld.current) return;
    projectMapHeld.current = false;
    void closePreviewProject();
  }, []);
  const [kind, setKind] = useState<'runtime' | 'double' | 'window' | null>(null);
  const [opening, setOpening] = useState(false);
  const [mode, setMode] = useState<'panel' | 'window'>('panel');
  const [canWindow, setCanWindow] = useState(false);
  const prefs = usePreviewPreferences();
  const keepSaves = keepSavesProp ?? prefs.keepSaves;

  useEffect(() => {
    let live = true;
    void windowReady().then((ok) => live && setCanWindow(ok)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [windowReady]);

  const snap = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    session?.getSnapshot ?? noSnapshot,
  );

  const plugins = useCallback(async () => {
    const host = pluginHost ?? (isTauri() ? { io: await nativePluginIo(fs), pack: packPreviewPlugin } : undefined);
    if (!host) return undefined;
    const cfg = (await fs.exists(joinPath(root, 'plugins.json'))) ? (JSON.parse(await fs.readText(joinPath(root, 'plugins.json'))) as { plugins?: LogicalDocument['plugins'] }) : {};
    return { ...host, ...(await collectPreviewPlugins(host.io, root, cfg.plugins ?? {})) };
  }, [fs, pluginHost, root]);

  const readInput = useCallback(async () => {
    const found = await plugins();
    return readProjectInput(fs, root, found ? { manifests: found.plugins.map((p) => p.input) } : {});
  }, [fs, plugins, root]);

  const pluginPacks = useCallback(
    (base: string) => async (warn: (message: string) => void) => {
      const found = await plugins();
      if (!found) return {};
      const untrusted = [...found.skipped, ...found.plugins.filter((p) => !p.trusted).map((p) => p.id)];
      if (untrusted.length) warn(`plugins fora do Preview (sem confirmação ou sem o pacote nesta máquina): ${untrusted.join(', ')}`);
      const files = await buildPluginPacks(found.io, root, found.plugins, found.pack);
      return Object.fromEntries(Object.entries(files).map(([ns, file]) => [ns, `${base}${file}`]));
    },
    [plugins, root],
  );

  const open = useCallback(async (inWindow = false) => {
    if (!frameHost.current || opening) return;
    setOpening(true);
    const panelUrls = previewUrls(detectPlatform());
    try {
      let next: PreviewSession;
      if (inWindow) {
        // Janela (PP §1.2): processo nativo, WebSocket local e token. O modo desenvolvedor liga o depurador remoto.
        const win = await (createWindow
          ? createWindow({ keepSaves, remoteDebug: prefs.developerMode, debugPort: prefs.debugPort })
          : defaultWindow(root, { keepSaves, remoteDebug: prefs.developerMode, debugPort: prefs.debugPort }));
        setKind('window');
        setMode('window');
        next = new PreviewSession({ fs, root, transport: win.transport, urls: win.urls, keepSaves, token: win.token, pluginPacks: pluginPacks(win.urls.pluginsBase ?? '') });
      } else {
        await openPreviewProject(root);
        projectMapHeld.current = true;
        const { transport, kind } = await (createTransport ? createTransport(frameHost.current) : defaultTransport(frameHost.current, panelUrls, t('studio/preview/frame_title')));
        setKind(kind);
        setMode('panel');
        next = new PreviewSession({ fs, root, transport, urls: panelUrls, keepSaves, pluginPacks: pluginPacks(panelUrls.pluginsBase ?? '') });
      }
      setSession(next);
      await next.open(readInput);
    } catch {
      // o motivo fica no snapshot da sessão (status "error") e no log
    } finally {
      setOpening(false);
    }
  }, [createTransport, createWindow, fs, keepSaves, opening, pluginPacks, readInput, prefs.debugPort, prefs.developerMode, root, setSession, t]);

  const close = useCallback(() => {
    usePreviewStore.getState().session?.dispose();
    setSession(null);
    setKind(null);
    frameHost.current?.replaceChildren();
    releaseProjectMap();
    void closePreviewWindow();
  }, [releaseProjectMap, setSession]);

  useEffect(() => () => {
    usePreviewStore.getState().session?.dispose();
    usePreviewStore.getState().setSession(null);
    releaseProjectMap();
    void closePreviewWindow();
  }, [releaseProjectMap]);

  const reloadFromDisk = useCallback(async () => {
    if (!session) return;
    await session.update(await readInput()).catch(() => undefined);
    await session.refreshPlugins().catch(() => undefined);
  }, [readInput, session]);

  // "Testar no jogo" e afins pedem daqui para abrir o Preview ou atualizar o que ele mostra
  const setControls = usePreviewStore((s) => s.setControls);
  useEffect(() => {
    setControls({ open: () => open(prefs.developerMode && canWindow), refresh: reloadFromDisk });
    return () => setControls(null);
  }, [canWindow, open, prefs.developerMode, reloadFromDisk, setControls]);

  const live = snap.status === 'ready';
  const running = snap.runState === 'RUNNING' || snap.runState === 'PAUSED';
  const run = (f: () => Promise<unknown>) => () => void f().catch(() => undefined);

  return (
    <section className="preview-panel" aria-label={t('studio/preview/panel')}>
      <div className="preview-bar" role="toolbar" aria-label={t('studio/preview/toolbar')}>
        {!session ? (
          <>
            <button type="button" onClick={() => void open(prefs.developerMode && canWindow)} disabled={opening}>
              {t(prefs.developerMode && canWindow ? 'studio/preview/open_window' : 'studio/preview/open')}
            </button>
            {!(prefs.developerMode && canWindow) && (
              <button type="button" onClick={() => void open(true)} disabled={opening || !canWindow} title={canWindow ? undefined : t('studio/preview/window_unavailable')}>
                {t('studio/preview/open_window')}
              </button>
            )}
            <label>
              <input type="checkbox" checked={keepSaves} disabled={keepSavesProp !== undefined} onChange={(e) => prefs.set({ keepSaves: e.target.checked })} />
              {t('studio/preview/keep_saves')}
            </label>
            <label>
              <input type="checkbox" checked={prefs.developerMode} onChange={(e) => prefs.set({ developerMode: e.target.checked })} />
              {t('studio/preview/developer_mode')}
            </label>
            {prefs.developerMode && (
              <label>
                {t('studio/preview/debug_port')}
                <input type="number" min={1024} max={65535} value={prefs.debugPort} onChange={(e) => prefs.set({ debugPort: Number(e.target.value) })} />
              </label>
            )}
          </>
        ) : (
          <>
            <button type="button" disabled={!live || running} onClick={run(() => session.start())}>
              {t('studio/preview/start')}
            </button>
            <button type="button" disabled={!live || !running} onClick={run(() => session.stop())}>
              {t('studio/preview/stop')}
            </button>
            {snap.runState === 'PAUSED' ? (
              <button type="button" onClick={run(() => session.resume())}>
                {t('studio/preview/resume')}
              </button>
            ) : (
              <button type="button" disabled={snap.runState !== 'RUNNING'} onClick={run(() => session.pause())}>
                {t('studio/preview/pause')}
              </button>
            )}
            <button type="button" disabled={snap.runState !== 'PAUSED'} onClick={run(() => session.step())}>
              {t('studio/preview/step')}
            </button>
            <button type="button" aria-pressed={snap.contentFilter} disabled={!live} onClick={run(() => session.setContentFilter(!snap.contentFilter))}>
              {t('studio/preview/stream_mode')}
            </button>
            <button type="button" disabled={!live} onClick={() => void reloadFromDisk()}>
              {t('studio/preview/reload_disk')}
            </button>
            <button type="button" onClick={close}>
              {t('studio/preview/close')}
            </button>
          </>
        )}
      </div>
      {session && (
        <p className="preview-status" role="status">
          {t(statusKey(snap.status, snap.runState))}
          {kind === 'double' && ` · ${t('studio/preview/double')}`}
          {mode === 'window' && ` · ${t('studio/preview/in_window')}`}
          {mode === 'window' && prefs.developerMode && ` · ${t('studio/preview/debugger', { port: prefs.debugPort })}`}
          {snap.reloads.lastMs !== null &&
            ` · ${t(snap.reloads.lastKind === 'full' ? 'studio/preview/last_full' : 'studio/preview/last_incremental', { ms: Math.round(snap.reloads.lastMs) })}`}
          {snap.error && ` · ${snap.error}`}
        </p>
      )}
      <div ref={frameHost} className="preview-frame-host" />
      {session && snap.log.length > 0 && (
        <ul className="preview-log" aria-label={t('studio/preview/log')}>
          {snap.log.slice(-8).map((entry, i) => (
            <li key={`${entry.at}-${i}`} data-level={entry.level}>
              {entry.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const noSubscribe = (): (() => void) => () => undefined;
const emptySnapshot = { status: 'idle', runState: null, contentFilter: false, reloads: { lastMs: null, lastKind: null }, log: [], error: null } as never;
const noSnapshot = () => emptySnapshot;

function statusKey(status: string, run: string | null): string {
  switch (status) {
    case 'connecting':
      return 'studio/preview/status/connecting';
    case 'ready':
      return run === 'RUNNING' ? 'studio/preview/status/running' : run === 'PAUSED' ? 'studio/preview/status/paused' : 'studio/preview/status/loaded';
    case 'closed':
      return 'studio/preview/status/closed';
    case 'error':
      return 'studio/preview/status/error';
    default:
      return 'studio/preview/status/closed';
  }
}
