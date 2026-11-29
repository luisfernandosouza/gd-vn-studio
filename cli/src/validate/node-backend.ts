/** Arquivos do disco para o validador (CLI e testes em Node). */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { FileBackend } from './files.js';

export const nodeBackend: FileBackend = {
  stat(p) {
    try {
      const st = statSync(p);
      return st.isDirectory() ? 'dir' : st.isFile() ? 'file' : null;
    } catch {
      return null;
    }
  },
  readdir(p) {
    try {
      return readdirSync(p);
    } catch {
      return [];
    }
  },
  readFile: (p) => readFileSync(p, 'utf8'),
};
