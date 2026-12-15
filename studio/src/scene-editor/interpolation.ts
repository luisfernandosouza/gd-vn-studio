/** Partes de um texto: trechos soltos e `{variável}` (chaves duplas são literais, Data Model §9). */
export type Piece = { text: string } | { variable: string };

export function splitInterpolation(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  let plain = '';
  const flush = (): void => {
    if (plain) out.push({ text: plain });
    plain = '';
  };
  for (const m of text.matchAll(/\{\{|\}\}|\{([^{}\s]+)\}/g)) {
    plain += text.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1] === undefined) plain += m[0].charAt(0);
    else {
      flush();
      out.push({ variable: m[1] });
    }
  }
  plain += text.slice(last);
  flush();
  return out;
}

/** O `{nome` aberto logo antes do cursor, se houver (não conta `{{`). */
export function openBrace(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|[^{])\{([\w.]*)$/.exec(text.slice(0, caret));
  const query = m?.[2];
  return query === undefined ? null : { start: caret - query.length - 1, query };
}

