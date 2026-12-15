import { invoke } from '@tauri-apps/api/core';

/**
 * Bytes de arquivos pelos comandos nativos `sheet_read_bytes` / `sheet_write_bytes` (`src-tauri/src/sheet_io.rs`).
 * Cruzam o IPC como corpo cru (ArrayBuffer), sem virar lista de números em JSON (F6.3, #329): um XLSX de alguns MB
 * não aloca milhões de números nem trava a interface.
 */
export async function readNativeBytes(path: string): Promise<Uint8Array> {
  const result: ArrayBuffer | number[] = await invoke('sheet_read_bytes', { path });
  // O IPC cai em JSON quando o protocolo cru não está disponível: aceita os dois formatos.
  return Array.isArray(result) ? Uint8Array.from(result) : new Uint8Array(result);
}

/** O caminho vai num cabeçalho (só ASCII), por isso em `encodeURIComponent`; o corpo são os bytes. */
export async function writeNativeBytes(path: string, data: Uint8Array): Promise<void> {
  await invoke<void>('sheet_write_bytes', data, { headers: { 'x-vn-path': encodeURIComponent(path) } });
}
