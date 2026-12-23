import { invoke, isTauri } from '@tauri-apps/api/core';

/** Comandos nativos do protocolo `vnpreview` (`src-tauri/src/lib.rs`). Fora do Tauri não fazem nada. */

/** O export Web do runtime está embutido no Studio? Sem ele, o painel usa o dublê (até o M6-14). */
export async function runtimeAvailable(): Promise<boolean> {
  return isTauri() && (await invoke<boolean>('preview_runtime_available'));
}

/**
 * Quantos usuários (Preview do painel, miniaturas de mídia) mantêm o mapa do `vnpreview` aberto. O mapa só
 * fecha quando o último sai: o Preview não derruba as miniaturas ao parar, e vice-versa (F2.1, #289).
 */
let projectUsers = 0;

/** Aponta o mapa de três prefixos do `vnpreview` para o projeto aberto (PP §1.1). */
export async function openPreviewProject(root: string): Promise<void> {
  projectUsers += 1;
  if (isTauri()) await invoke('preview_open_project', { root });
}

export async function closePreviewProject(): Promise<void> {
  projectUsers = Math.max(0, projectUsers - 1);
  if (projectUsers === 0 && isTauri()) await invoke('preview_close_project');
}

/** Preview em janela (PP §1.2, M6-11). */
export interface OpenedPreviewWindow {
  port: number;
  token: string;
  pid: number;
}

export interface PreviewWindowOptions {
  root: string;
  keepSaves: boolean;
  /** Modo desenvolvedor: `--remote-debug tcp://127.0.0.1:<debugPort>` (Plugin SDK §12.3). */
  remoteDebug: boolean;
  debugPort?: number;
}

/** O Godot embutido e o `runtime-preview.pck` estão no Studio? */
export async function windowAvailable(): Promise<boolean> {
  return isTauri() && (await invoke<boolean>('preview_window_available'));
}

/** O Studio escolhe a porta e o token e abre o runtime nativo; devolve onde conectar. */
export async function openPreviewWindow(options: PreviewWindowOptions): Promise<OpenedPreviewWindow> {
  return invoke<OpenedPreviewWindow>('preview_window_open', { options });
}

export async function previewWindowRunning(): Promise<boolean> {
  return isTauri() && (await invoke<boolean>('preview_window_running'));
}

export async function closePreviewWindow(): Promise<void> {
  if (isTauri()) await invoke('preview_window_close');
}

/** O Godot embutido empacota a cópia do plugin em `.vnstudio/preview/plugins/<name>.pck` (PP §1.3). */
export async function packPreviewPlugin(root: string, name: string, namespace: string): Promise<void> {
  if (!isTauri()) throw new Error('empacotar plugins só existe no app do Studio');
  await invoke('preview_pack_plugin', { root, name, namespace });
}
