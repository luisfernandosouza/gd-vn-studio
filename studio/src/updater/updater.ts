import { isTauri } from '@tauri-apps/api/core';
import { flushPending } from '../document/close-guard';

/** Uma versão nova encontrada no `latest.json` das Releases. Nada é baixado até `install()` ser chamado. */
export interface PendingUpdate {
  version: string;
  /** Baixa, instala e reinicia o Studio. `onProgress` recebe 0–100 (ou `null` se o tamanho é desconhecido). */
  install(onProgress: (percent: number | null) => void): Promise<void>;
}

export interface UpdaterApi {
  /** `null` quando está na versão mais recente, sem rede, ou o build não tem atualizador (desenvolvimento). */
  check(): Promise<PendingUpdate | null>;
}

/** O atualizador do Tauri (plugin `updater`): só existe no app empacotado. Falha de rede nunca atrapalha o uso. */
export function nativeUpdater(): UpdaterApi {
  return {
    async check() {
      if (!isTauri()) return null;
      try {
        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check();
        if (!update) return null;
        return {
          version: update.version,
          async install(onProgress) {
            // O instalador fecha o Studio sem passar pelo pedido de fechar: grava antes (F1.1).
            const problem = await flushPending();
            if (problem !== null) throw new Error(problem);
            let total = 0;
            let done = 0;
            await update.downloadAndInstall((event) => {
              if (event.event === 'Started') {
                total = event.data.contentLength ?? 0;
                onProgress(total ? 0 : null);
              } else if (event.event === 'Progress') {
                done += event.data.chunkLength;
                onProgress(total ? Math.min(100, Math.round((done / total) * 100)) : null);
              }
            });
            const { relaunch } = await import('@tauri-apps/plugin-process');
            await relaunch();
          },
        };
      } catch {
        return null;
      }
    },
  };
}
