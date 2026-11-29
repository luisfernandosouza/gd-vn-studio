/**
 * Lê o texto de um `.docx` (Req §10) sem biblioteca: o arquivo é um zip, e o texto está em
 * `word/document.xml`. Cada parágrafo vira uma linha; quebra de linha (Shift+Enter) também.
 */
const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number): number => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Conteúdo de uma entrada do zip, pelo diretório central (que tem os tamanhos mesmo com "data descriptor"). */
export async function readZipEntry(zip: Uint8Array, wanted: string): Promise<Uint8Array | null> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (u32(zip, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = u16(zip, eocd + 10);
  let p = u32(zip, eocd + 16);
  for (let n = 0; n < count; n++) {
    if (u32(zip, p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = u16(zip, p + 10);
    const size = u32(zip, p + 20);
    const nameLen = u16(zip, p + 28);
    const extraLen = u16(zip, p + 30);
    const commentLen = u16(zip, p + 32);
    const local = u32(zip, p + 42);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      if (u32(zip, local) !== 0x04034b50) throw new Error('bad zip entry');
      const start = local + 30 + u16(zip, local + 26) + u16(zip, local + 28);
      const body = zip.subarray(start, start + size);
      if (method === 0) return body;
      if (method === 8) return inflateRaw(body);
      throw new Error('unsupported zip method');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });

/** Texto do `word/document.xml`, um parágrafo por linha. */
export function docxXmlToText(xml: string): string {
  const token = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\s*\/>/g;
  return xml
    .split('</w:p>')
    .map((para) => {
      let out = '';
      for (const m of para.matchAll(token)) out += m[1] !== undefined ? decode(m[1]) : m[0].startsWith('<w:tab') ? '\t' : '\n';
      return out;
    })
    .join('\n')
    .replace(/\n+$/, '');
}

export async function readDocxText(bytes: Uint8Array): Promise<string> {
  const doc = await readZipEntry(bytes, 'word/document.xml');
  if (!doc) throw new Error('not a docx');
  return docxXmlToText(new TextDecoder().decode(doc));
}
