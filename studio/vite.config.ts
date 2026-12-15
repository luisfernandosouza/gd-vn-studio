/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// F4.3 (#309): o lado do plugin da bridge (sdk/editor/src/client.ts) empacotado num módulo ESM, como texto. É o código que
// o Studio injeta no iframe sandbox das Editor Extensions, onde não há como resolver `import` de pacotes.
const EXTENSION_CLIENT = 'virtual:vn-extension-client';
function extensionClient(): Plugin {
  const entry = fileURLToPath(new URL('../sdk/editor/src/client.ts', import.meta.url));
  return {
    name: 'vn-extension-client',
    resolveId: (id) => (id === EXTENSION_CLIENT ? `\0${EXTENSION_CLIENT}` : undefined),
    async load(id) {
      if (id !== `\0${EXTENSION_CLIENT}`) return undefined;
      const { rolldown } = await import('rolldown');
      const bundle = await rolldown({ input: entry, platform: 'browser' });
      try {
        const { output } = await bundle.generate({ format: 'esm' });
        return `export default ${JSON.stringify(output[0].code)};`;
      } finally {
        await bundle.close();
      }
    },
  };
}

// Servidor de desenvolvimento numa porta fixa: o tauri.conf.json aponta devUrl para ela.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), extensionClient()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    // Webviews do Tauri 2: WebView2 (Windows), WKWebView (macOS), WebKitGTK 4.1 (Linux).
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15',
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'preview/**/*.test.{ts,tsx}'],
  },
});
