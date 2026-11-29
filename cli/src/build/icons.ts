/**
 * Ícones por plataforma (Build System §7.1, tarefa M5-11): gera `.ico` (Windows) e `.icns` (macOS) a partir do PNG de
 * `build.icon`, sem dependências. O Godot só embute o ícone no `.exe` com o `rcedit`; com o `.ico` pronto no preset o
 * export usa o arquivo direto e o macOS não depende da conversão do próprio Godot.
 *
 * Só PNG de 8 bits (cinza, cinza+alfa, RGB, RGBA ou paleta), sem entrelaçamento. Outro formato devolve `undefined`
 * e o build segue com o ícone do `project.godot` (aviso no relatório).
 */
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface Raster {
  width: number;
  height: number;
  /** RGBA, 8 bits por canal. */
  data: Uint8Array;
}

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const body = Buffer.concat([head.subarray(4), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

/** Decodifica um PNG; `undefined` se o formato não for suportado. */
export function decodePng(png: Uint8Array): Raster | undefined {
  const buf = Buffer.from(png);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) return undefined;
  let width = 0;
  let height = 0;
  let colorType = -1;
  let palette: Buffer | undefined;
  let trns: Buffer | undefined;
  const idat: Buffer[] = [];
  for (let off = 8; off + 12 <= buf.length; ) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      colorType = data[9]!;
      if (depth !== 8 || data[12] !== 0) return undefined;
    } else if (type === 'PLTE') palette = Buffer.from(data);
    else if (type === 'tRNS') trns = Buffer.from(data);
    else if (type === 'IDAT') idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels || width === 0 || height === 0 || (colorType === 3 && !palette)) return undefined;
  const stride = width * channels;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return undefined;
  }
  if (raw.length < (stride + 1) * height) return undefined;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels]! : 0;
      let v = line[x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter > 4) return undefined;
      px[y * stride + x] = v & 0xff;
    }
  }
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels;
    let r: number, g: number, b: number, a = 255;
    if (colorType === 6) [r, g, b, a] = [px[s]!, px[s + 1]!, px[s + 2]!, px[s + 3]!];
    else if (colorType === 2) [r, g, b] = [px[s]!, px[s + 1]!, px[s + 2]!];
    else if (colorType === 0) r = g = b = px[s]!;
    else if (colorType === 4) {
      r = g = b = px[s]!;
      a = px[s + 1]!;
    } else {
      const idx = px[s]!;
      [r, g, b] = [palette![idx * 3]!, palette![idx * 3 + 1]!, palette![idx * 3 + 2]!];
      a = trns && idx < trns.length ? trns[idx]! : 255;
    }
    out.set([r, g, b, a], i * 4);
  }
  return { width, height, data: out };
}

export function encodePng(img: Raster): Buffer {
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Reduz para `size`×`size` com filtro de caixa (média ponderada por alfa); a origem é recortada ao centro, quadrada. */
export function resizeSquare(img: Raster, size: number): Raster {
  const side = Math.min(img.width, img.height);
  const ox = Math.floor((img.width - side) / 2);
  const oy = Math.floor((img.height - side) / 2);
  const out = new Uint8Array(size * size * 4);
  const scale = side / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const x0 = x * scale;
      const x1 = (x + 1) * scale;
      const y0 = y * scale;
      const y1 = (y + 1) * scale;
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const w = wy * (Math.min(sx + 1, x1) - Math.max(sx, x0));
          const i = ((oy + sy) * img.width + ox + sx) * 4;
          const al = img.data[i + 3]! * w;
          r += img.data[i]! * al;
          g += img.data[i + 1]! * al;
          b += img.data[i + 2]! * al;
          a += al;
          wsum += w;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) out.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / wsum)], o);
    }
  }
  return { width: size, height: size, data: out };
}

/** Tamanhos do `.ico` (Windows aceita PNG dentro do `.ico` desde o Vista). */
export const ICO_SIZES = [16, 32, 48, 64, 128, 256] as const;
/** Tipos PNG do `.icns` e seus tamanhos. */
export const ICNS_TYPES: readonly (readonly [string, number])[] = [
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
];

/** O menor tamanho que a origem alcança sem ampliar; sempre há ao menos um. */
function sizesFor(img: Raster, wanted: readonly number[]): number[] {
  const side = Math.min(img.width, img.height);
  const ok = wanted.filter((s) => s <= side);
  return ok.length ? ok : [Math.min(...wanted)];
}

export function makeIco(img: Raster): Buffer {
  const sizes = sizesFor(img, ICO_SIZES);
  const pngs = sizes.map((s) => encodePng(resizeSquare(img, s)));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); // tipo: ícone
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head[e] = s === 256 ? 0 : s;
    head[e + 1] = s === 256 ? 0 : s;
    head.writeUInt16LE(1, e + 4); // planos
    head.writeUInt16LE(32, e + 6); // bits por pixel
    head.writeUInt32LE(pngs[i]!.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += pngs[i]!.length;
  });
  return Buffer.concat([head, ...pngs]);
}

export function makeIcns(img: Raster): Buffer {
  const wanted = ICNS_TYPES.map(([, s]) => s);
  const sizes = sizesFor(img, wanted);
  const parts = ICNS_TYPES.filter(([, s]) => sizes.includes(s)).map(([type, s]) => {
    const png = encodePng(resizeSquare(img, s));
    const h = Buffer.alloc(8);
    h.write(type, 0, 'latin1');
    h.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([h, png]);
  });
  const total = 8 + parts.reduce((n, p) => n + p.length, 0);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(total, 4);
  return Buffer.concat([head, ...parts]);
}
