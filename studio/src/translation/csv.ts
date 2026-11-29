/** CSV UTF-8 (RFC 4180) da planilha de tradução (Req §9). */

const BOM = String.fromCodePoint(0xfeff);
const needsQuotes = /[",\r\n;]|^\s|\s$/;

/** Gera o CSV com BOM (o Excel só reconhece UTF-8 com ele) e linhas CRLF. */
export function encodeCsv(table: readonly (readonly string[])[]): string {
  const cell = (v: string) => (needsQuotes.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return `${BOM}${table.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Separador pela linha de cabeçalho: o Excel em português grava `;`, outros programas `,` ou tabulação. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length - 1] as const);
  return counts.reduce((best, c) => (c[1] > best[1] ? c : best))[0];
}

export function decodeCsv(input: string): string[][] {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && !started) {
      quoted = true;
      started = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
      started = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
      started = true;
    }
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}
