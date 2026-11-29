/**
 * Acesso aos arquivos do projeto, na mesma ordem que o `pathlib` do validador de referência.
 *
 * Os arquivos vêm de um {@link FileBackend}: o disco (Node, `node-backend.ts`) ou um conjunto em memória
 * (o Studio valida o documento aberto sem gravar nada). O validador é síncrono, então o backend também é.
 */
import path from './path.js';
import { cmpStr, parseJson, type J } from './py.js';

export interface FileBackend {
  /** `file`, `dir` ou `null` quando o caminho não existe. */
  stat(p: string): 'file' | 'dir' | null;
  /** Nomes (não caminhos) dentro da pasta; pasta inexistente dá lista vazia. */
  readdir(p: string): string[];
  /** Texto UTF-8 do arquivo; lança se não existe. */
  readFile(p: string): string;
}

let backend: FileBackend | null = null;

/** Roda `fn` com os arquivos vindos de `b` e devolve o backend anterior ao terminar. */
export function withBackend<T>(b: FileBackend, fn: () => T): T {
  const previous = backend;
  backend = b;
  try {
    return fn();
  } finally {
    backend = previous;
  }
}

function current(): FileBackend {
  if (!backend) throw new Error('validador sem acesso a arquivos (use withBackend)');
  return backend;
}

export const isFile = (p: string): boolean => current().stat(p) === 'file';
export const isDir = (p: string): boolean => current().stat(p) === 'dir';
export const exists = (p: string): boolean => current().stat(p) !== null;
export function readdir(p: string): string[] {
  return current().readdir(p);
}

/** Texto do arquivo com as quebras de linha normalizadas (como `read_text` do Python). */
export function readText(p: string): string {
  return current().readFile(p).replace(/\r\n?/g, '\n');
}
export function loadJson(p: string): J {
  return parseJson(current().readFile(p));
}

/** Ordem de `sorted()` em objetos `Path`: parte a parte. */
export function cmpPath(a: string, b: string): number {
  const pa = a.split(/[\\/]+/);
  const pb = b.split(/[\\/]+/);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const c = cmpStr(pa[i]!, pb[i]!);
    if (c) return c;
  }
  return pa.length - pb.length;
}

function entries(dir: string): string[] {
  try {
    return current().readdir(dir);
  } catch {
    return [];
  }
}

/** `sorted(dir.glob("*<ext>"))`, só arquivos. */
export function globFiles(dir: string, ext: string): string[] {
  return entries(dir)
    .filter((n) => n.endsWith(ext))
    .map((n) => path.join(dir, n))
    .filter(isFile)
    .sort(cmpPath);
}

/** `sorted(dir.rglob("*"))` com filtro, só arquivos. */
export function rglobFiles(dir: string, accept: (name: string) => boolean = () => true): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of entries(d)) {
      const p = path.join(d, n);
      const kind = current().stat(p);
      if (kind === 'dir') walk(p);
      else if (kind === 'file' && accept(n)) out.push(p);
    }
  };
  walk(dir);
  return out.sort(cmpPath);
}

/** Caminho relativo com `/`, como `str(p.relative_to(root))` no Linux. */
export function rel(root: string, p: string): string {
  return path.relative(root, p);
}
