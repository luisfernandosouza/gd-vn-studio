import { isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { t } from '../i18n';
import { readNativeBytes, writeNativeBytes } from '../native-bytes';

/** Entrada e saída das planilhas: diálogos nativos no app, `download` e `<input type=file>` no navegador. */
export interface SheetIo {
  /** Grava a planilha e devolve onde ficou (`null` se o autor cancelou). */
  saveSheet(fileName: string, data: Uint8Array | string): Promise<string | null>;
  /** Pede uma planilha `.xlsx` ou `.csv` e devolve o conteúdo (`null` se cancelou). */
  pickSheet(): Promise<{ name: string; bytes: Uint8Array } | null>;
}

const extOf = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();
const toBytes = (data: Uint8Array | string): Uint8Array => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

const tauriSheetIo: SheetIo = {
  async saveSheet(fileName, data) {
    const ext = extOf(fileName);
    const path = await save({ defaultPath: fileName, filters: [{ name: ext === 'csv' ? 'CSV' : 'Excel', extensions: [ext] }] });
    if (!path) return null;
    await writeNativeBytes(path, toBytes(data));
    return path;
  },
  async pickSheet() {
    const picked = await open({ multiple: false, directory: false, title: t('studio/translation/import'), filters: [{ name: 'Excel, CSV', extensions: ['xlsx', 'csv'] }] });
    if (typeof picked !== 'string') return null;
    const bytes = await readNativeBytes(picked);
    return { name: picked.split(/[\\/]/).pop() ?? picked, bytes };
  },
};

const browserSheetIo: SheetIo = {
  async saveSheet(fileName, data) {
    const blob = new Blob([toBytes(data) as BlobPart], { type: extOf(fileName) === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return fileName;
  },
  pickSheet() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx,.csv';
      input.onchange = async () => {
        const file = input.files?.[0];
        resolve(file ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null);
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  },
};

export const nativeSheetIo = (): SheetIo => (isTauri() ? tauriSheetIo : browserSheetIo);
