// Fonte de teste: só a tabela `cmap`, um glifo por caractere.
/** Fonte mínima com só a tabela `cmap` (formato 4 ou 12), um glifo por caractere. */
export function makeFont(codePoints: number[], format: 4 | 12): Uint8Array {
  const sorted = [...new Set(codePoints)].sort((a, b) => a - b);
  let sub: number[];
  const w16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
  const w32 = (n: number): number[] => [...w16(n >>> 16), ...w16(n & 0xffff)];
  if (format === 12) {
    sub = [...w16(12), ...w16(0), ...w32(16 + sorted.length * 12), ...w32(0), ...w32(sorted.length)];
    sorted.forEach((cp, i) => sub.push(...w32(cp), ...w32(cp), ...w32(i + 1)));
  } else {
    const segs = [...sorted, 0xffff];
    const n = segs.length;
    sub = [...w16(4), ...w16(16 + n * 8), ...w16(0), ...w16(n * 2), ...w16(0), ...w16(0), ...w16(0)];
    segs.forEach((cp) => sub.push(...w16(cp)));
    sub.push(...w16(0));
    segs.forEach((cp) => sub.push(...w16(cp)));
    segs.forEach((cp) => sub.push(...w16(cp === 0xffff ? 1 : (1 - cp) & 0xffff)));
    segs.forEach(() => sub.push(...w16(0)));
  }
  const cmap = [...w16(0), ...w16(1), ...w16(3), ...w16(format === 12 ? 10 : 1), ...w32(12), ...sub];
  const header = [...w32(0x00010000), ...w16(1), ...w16(16), ...w16(0), ...w16(0)];
  const record = [...[...'cmap'].map((c) => c.charCodeAt(0)), ...w32(0), ...w32(28), ...w32(cmap.length)];
  return Uint8Array.from([...header, ...record, ...cmap]);
}

export const codes = (text: string): number[] => [...text].map((c) => c.codePointAt(0)!);
