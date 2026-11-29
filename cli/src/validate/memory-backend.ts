/** Arquivos em memória para o validador: `caminho → texto`, com as pastas deduzidas dos caminhos. */
import type { FileBackend } from './files.js';

/** Os caminhos devem ser absolutos e com `/` (a raiz do projeto mais o caminho relativo). */
export function memoryBackend(files: ReadonlyMap<string, string>): FileBackend {
  const children = new Map<string, Set<string>>();
  const add = (dir: string, name: string) => {
    let set = children.get(dir);
    if (!set) children.set(dir, (set = new Set()));
    set.add(name);
  };
  for (const file of files.keys()) {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i++) add(parts.slice(0, i).join('/') || '/', parts[i]!);
  }
  const key = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  return {
    stat: (p) => (files.has(key(p)) ? 'file' : children.has(key(p)) ? 'dir' : null),
    readdir: (p) => [...(children.get(key(p)) ?? [])],
    readFile(p) {
      const text = files.get(key(p));
      if (text === undefined) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return text;
    },
  };
}
