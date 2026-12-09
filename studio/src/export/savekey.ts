/** Chave de saves entre máquinas (Build System §8.1): o Studio chama `vnstudio save-key` pelo comando nativo. */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { create } from 'zustand';
import { t } from '../i18n';

interface SaveKeyRun {
  code: number;
  stdout: string;
  stderr: string;
}

const run = (args: string[], password?: string) => invoke<SaveKeyRun>('save_key_run', { args, password: password ?? null });
const message = (r: SaveKeyRun): string => r.stderr.replace(/^erro:\s*/m, '').trim() || `código ${r.code}`;

/** `true`/`false` se o cofre desta máquina tem a chave com a impressão digital do projeto; `null` fora do app. */
export async function checkSaveKey(projectRoot: string): Promise<boolean | null> {
  if (!isTauri()) return null;
  try {
    const r = await run(['status', projectRoot, '--json']);
    return (JSON.parse(r.stdout) as { available: boolean }).available;
  } catch {
    return null;
  }
}

export type KeyOutcome = { kind: 'done'; text: string } | { kind: 'cancelled' } | { kind: 'error'; text: string };

/** Pedido de senha: a tela dos `.vnkey` mostra o diálogo (`PasswordDialog`) e devolve o que o autor digitou. */
interface PasswordRequest {
  id: number;
  mode: 'export' | 'import';
  resolve: (password: string | null) => void;
}
export const usePasswordRequest = create<{ request: PasswordRequest | null }>(() => ({ request: null }));
let nextRequest = 0;
export function askPassword(mode: 'export' | 'import'): Promise<string | null> {
  return new Promise((resolve) => usePasswordRequest.setState({ request: { id: ++nextRequest, mode, resolve } }));
}

export async function exportSaveKeyFile(projectRoot: string, projectId: string): Promise<KeyOutcome> {
  if (!isTauri()) return { kind: 'error', text: t('studio/savekey/only_app') };
  const path = await save({ title: t('studio/savekey/pick_export'), defaultPath: `${projectId}.vnkey`, filters: [{ name: 'VN Studio key', extensions: ['vnkey'] }] });
  if (!path) return { kind: 'cancelled' };
  const password = await askPassword('export');
  if (password === null) return { kind: 'cancelled' };
  const r = await run(['export', projectRoot, '--out', path], password);
  return r.code === 0 ? { kind: 'done', text: t('studio/savekey/exported', { path }) } : { kind: 'error', text: message(r) };
}

export async function importSaveKeyFile(projectRoot: string): Promise<KeyOutcome> {
  if (!isTauri()) return { kind: 'error', text: t('studio/savekey/only_app') };
  const picked = await open({ title: t('studio/savekey/pick_import'), multiple: false, directory: false, filters: [{ name: 'VN Studio key', extensions: ['vnkey'] }] });
  if (typeof picked !== 'string') return { kind: 'cancelled' };
  const password = await askPassword('import');
  if (password === null) return { kind: 'cancelled' };
  const r = await run(['import', picked, '--project', projectRoot], password);
  return r.code === 0 ? { kind: 'done', text: t('studio/savekey/imported') } : { kind: 'error', text: message(r) };
}
