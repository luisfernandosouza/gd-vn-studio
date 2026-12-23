/**
 * Iframe de uma Editor Extension (Plugin SDK §10.1): `sandbox="allow-scripts"` SEM `allow-same-origin`
 * (origem opaca: sem cookies, storage, nem o IPC do Tauri), com CSP própria. O código do plugin entra
 * como texto no `srcdoc`; o iframe só enxerga o Studio pela bridge (`postMessage`).
 */
import { sha256Hex } from '../translation/sha256';
import { isBridgeMessage, type BridgeMessage, type BridgeTransport } from '../../../sdk/editor/src/bridge';

/**
 * Antes de tudo, o bootstrap tira do iframe a ponte nativa do WebView2 (`chrome.webview`, `ipc.postMessage`), que o
 * Windows injeta em todo frame: o Tauri já recusa a origem opaca, e isto é uma defesa a mais (#402).
 * O bootstrap é ESTÁTICO: o mesmo texto para todo plugin, então o hash dele cabe na CSP do app (`tauri.conf.json`) sem
 * `'unsafe-inline'`. O código do cliente da bridge e o do plugin chegam depois, por `postMessage`, e são carregados como
 * módulos `blob:`; nada disso fica no `srcdoc`.
 */
export const BOOT_SCRIPT = `
for (const [o, k] of [[window, 'chrome'], [window.chrome, 'webview'], [window.ipc, 'postMessage']]) {
  try { if (o && k in o && !delete o[k]) Object.defineProperty(o, k, { value: undefined }); } catch {}
}
const toUrl = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
const send = (method, params) => parent.postMessage({ vn: 1, t: 'evt', method, params }, '*');
addEventListener('message', async function boot(e) {
  const b = e.data;
  if (e.source !== parent || !b || b.vn !== 1 || b.t !== 'boot') return;
  removeEventListener('message', boot);
  const transport = {
    post: (m) => parent.postMessage(m, '*'),
    listen: (cb) => { const h = (ev) => { if (ev.source === parent) cb(ev.data); }; addEventListener('message', h); return () => removeEventListener('message', h); },
  };
  try {
    const client = await import(toUrl(b.clientSource));
    const plugin = await import(toUrl(b.pluginSource));
    await client.connectExtension(transport, plugin, { pluginId: b.pluginId, namespace: b.namespace });
    send('lifecycle.ready', []);
  } catch (err) {
    send('lifecycle.failed', [String((err && err.message) || err)]);
  }
});
send('lifecycle.loaded', []);
`;

/** Hash do bootstrap no formato da CSP (`sha256-<base64>`); é o que o `tauri.conf.json` precisa listar em `script-src`. */
export const BOOT_HASH = `sha256-${btoa(String.fromCharCode(...(sha256Hex(new TextEncoder().encode(BOOT_SCRIPT)).match(/../g) ?? []).map((h) => parseInt(h, 16))))}`;

/** CSP do iframe: nada de rede; só o bootstrap (por hash) e os módulos `blob:` do cliente e do plugin. */
export const EXTENSION_CSP = `default-src 'none'; script-src '${BOOT_HASH}' blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src 'none'; form-action 'none'`;

export const EXTENSION_SANDBOX = 'allow-scripts';

/** Documento do iframe: só o bootstrap estático. */
export function buildSrcdoc(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${EXTENSION_CSP}"></head><body><script type="module">${BOOT_SCRIPT}</script></body></html>`;
}

/** O que o Studio manda ao bootstrap quando ele avisa que carregou: o cliente da bridge e o código do plugin. */
export interface ExtensionBoot {
  pluginId: string;
  namespace: string;
  /** JS (ESM) de `@vnstudio/editor-sdk/client` já empacotado. */
  clientSource: string;
  /** `editor/dist/index.js` do plugin. */
  pluginSource: string;
}

export type ExtensionStatus = 'loading' | 'ready' | 'failed';

export interface MountedExtension {
  iframe: HTMLIFrameElement;
  transport: BridgeTransport;
  dispose(): void;
}

/**
 * Cria o iframe e o transporte do lado do Studio. Só aceita mensagens cujo `source` é a janela deste
 * iframe (a origem dele é opaca, então a `origin` não serve de prova).
 */
export function mountExtensionFrame(container: HTMLElement, boot: ExtensionBoot, onStatus: (status: ExtensionStatus, detail?: string) => void = () => {}, win: Window = window): MountedExtension {
  const iframe = container.ownerDocument.createElement('iframe');
  iframe.setAttribute('sandbox', EXTENSION_SANDBOX);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('csp', EXTENSION_CSP);
  iframe.srcdoc = buildSrcdoc();
  const listeners = new Set<(m: unknown) => void>();
  const onMessage = (e: MessageEvent): void => {
    if (e.source !== iframe.contentWindow || !isBridgeMessage(e.data)) return;
    const m = e.data as { t?: string; method?: string; params?: unknown[] };
    if (m.t === 'evt' && m.method === 'lifecycle.loaded') {
      iframe.contentWindow?.postMessage({ vn: 1, t: 'boot', ...boot }, '*');
      return;
    }
    if (m.t === 'evt' && m.method === 'lifecycle.ready') onStatus('ready');
    if (m.t === 'evt' && m.method === 'lifecycle.failed') onStatus('failed', String(m.params?.[0] ?? ''));
    for (const cb of listeners) cb(e.data);
  };
  win.addEventListener('message', onMessage);
  const transport: BridgeTransport = {
    // `targetOrigin` "*" é o único possível com origem opaca; a mensagem só vai para essa janela.
    post: (m: BridgeMessage) => iframe.contentWindow?.postMessage(m, '*'),
    listen: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  container.appendChild(iframe);
  return {
    iframe,
    transport,
    dispose() {
      win.removeEventListener('message', onMessage);
      listeners.clear();
      iframe.remove();
    },
  };
}
