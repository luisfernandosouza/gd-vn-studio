/**
 * Iframe de uma Editor Extension (Plugin SDK §10.1): `sandbox="allow-scripts"` SEM `allow-same-origin`
 * (origem opaca: sem cookies, storage, nem o IPC do Tauri), com CSP própria. O código do plugin entra
 * como texto no `srcdoc`; o iframe só enxerga o Studio pela bridge (`postMessage`).
 */
import { isBridgeMessage, type BridgeMessage, type BridgeTransport } from '../../../sdk/editor/src/bridge';

/** CSP do iframe: nada de rede, só o script inline do bootstrap e o módulo do plugin (`blob:`). */
export const EXTENSION_CSP = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; form-action 'none'";

export const EXTENSION_SANDBOX = 'allow-scripts';

/** Impede que o código do plugin feche o `<script>` do bootstrap. */
const escapeForScript = (code: string): string => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

/**
 * Documento do iframe. `clientSource` é o JS (ESM) do `@vnstudio/editor-sdk/client` já empacotado com o
 * bootstrap; `pluginSource` é o `editor/dist/index.js` do plugin.
 */
export function buildSrcdoc(opts: { pluginId: string; namespace: string; clientSource: string; pluginSource: string }): string {
  const init = JSON.stringify({ pluginId: opts.pluginId, namespace: opts.namespace }).replace(/</g, '\\u003c');
  const boot = `
const init = ${init};
const toUrl = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
const client = await import(toUrl(${JSON.stringify(opts.clientSource).replace(/</g, '\\u003c')}));
const plugin = await import(toUrl(${JSON.stringify(opts.pluginSource).replace(/</g, '\\u003c')}));
const transport = {
  post: (m) => parent.postMessage(m, '*'),
  listen: (cb) => { const h = (e) => { if (e.source === parent) cb(e.data); }; addEventListener('message', h); return () => removeEventListener('message', h); },
};
await client.connectExtension(transport, plugin, init);
parent.postMessage({ vn: 1, t: 'evt', method: 'lifecycle.ready', params: [] }, '*');`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${EXTENSION_CSP}"></head><body><script type="module">${escapeForScript(boot)}</script></body></html>`;
}

export interface MountedExtension {
  iframe: HTMLIFrameElement;
  transport: BridgeTransport;
  dispose(): void;
}

/**
 * Cria o iframe e o transporte do lado do Studio. Só aceita mensagens cujo `source` é a janela deste
 * iframe (a origem dele é opaca, então a `origin` não serve de prova).
 */
export function mountExtensionFrame(container: HTMLElement, srcdoc: string, win: Window = window): MountedExtension {
  const iframe = container.ownerDocument.createElement('iframe');
  iframe.setAttribute('sandbox', EXTENSION_SANDBOX);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.setAttribute('csp', EXTENSION_CSP);
  iframe.srcdoc = srcdoc;
  const listeners = new Set<(m: unknown) => void>();
  const onMessage = (e: MessageEvent): void => {
    if (e.source !== iframe.contentWindow || !isBridgeMessage(e.data)) return;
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
