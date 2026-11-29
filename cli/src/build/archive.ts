/**
 * Entrega final (Build System §7.2, pós-exportação): `.tar.gz` do Linux, que preserva o bit de execução, e
 * `.zip` das demais plataformas. O tar é escrito aqui (ustar) para a CLI não depender do `tar` do sistema,
 * que o Windows não traz de forma confiável. Reprodutível: entradas em ordem, data fixa, dono zerado.
 */
import { gzipSync } from 'node:zlib';

export interface TarEntry {
  /** Caminho com `/`, relativo à raiz. */
  path: string;
  data: Uint8Array;
  /** Bits de permissão (padrão 0o644). */
  mode?: number;
}

const BLOCK = 512;

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, '0') + '\0';
}

function field(buf: Buffer, offset: number, text: string, width: number): void {
  const b = Buffer.from(text, 'utf8');
  if (b.length > width) throw new Error(`campo longo demais para o tar: ${text}`);
  b.copy(buf, offset);
}

/** Divide `path` em `prefix` + `name` do ustar (100 e 155 bytes). */
function splitPath(path: string): { prefix: string; name: string } {
  if (Buffer.byteLength(path) <= 100) return { prefix: '', name: path };
  const parts = path.split('/');
  for (let i = parts.length - 1; i > 0; i--) {
    const prefix = parts.slice(0, i).join('/');
    const name = parts.slice(i).join('/');
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) return { prefix, name };
  }
  throw new Error(`caminho longo demais para o tar: ${path}`);
}

function header(e: TarEntry): Buffer {
  const h = Buffer.alloc(BLOCK);
  const { prefix, name } = splitPath(e.path);
  field(h, 0, name, 100);
  field(h, 100, octal(e.mode ?? 0o644, 8), 8);
  field(h, 108, octal(0, 8), 8); // uid
  field(h, 116, octal(0, 8), 8); // gid
  field(h, 124, octal(e.data.length, 12), 12);
  field(h, 136, octal(0, 12), 12); // mtime fixo (1970): a mesma árvore dá o mesmo arquivo
  h.fill(0x20, 148, 156); // checksum: oito espaços durante o cálculo
  h[156] = '0'.charCodeAt(0); // arquivo comum
  field(h, 257, 'ustar\0', 6);
  field(h, 263, '00', 2);
  field(h, 345, prefix, 155);
  let sum = 0;
  for (const b of h) sum += b;
  field(h, 148, sum.toString(8).padStart(6, '0') + '\0 ', 8);
  return h;
}

/** `.tar` sem compressão. Entradas em ordem de bytes do caminho. */
export function writeTar(entries: TarEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  const parts: Buffer[] = [];
  for (const e of sorted) {
    parts.push(header(e), Buffer.from(e.data));
    const pad = (BLOCK - (e.data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2)); // fim do arquivo
  return Buffer.concat(parts);
}

/** `.tar.gz` reprodutível (cabeçalho do gzip sem data, `OS` fixo). */
export function writeTarGz(entries: TarEntry[]): Buffer {
  const gz = gzipSync(writeTar(entries), { level: 9 });
  gz.writeUInt32LE(0, 4); // MTIME
  gz[9] = 3; // OS = Unix, para o mesmo arquivo em qualquer máquina
  return gz;
}
