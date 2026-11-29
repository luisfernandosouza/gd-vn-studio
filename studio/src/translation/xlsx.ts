import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * XLSX mínimo (uma planilha, só texto) para a tradução (Req §9). Escreve com `inlineStr`; lê também
 * `sharedStrings`, que é o que Excel, LibreOffice e Google Planilhas gravam ao salvar.
 */
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s: string): string => s.replace(INVALID_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function columnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    name = String.fromCharCode(65 + r) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Za-z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export interface XlsxOptions {
  sheetName?: string;
  /** Largura de cada coluna, em caracteres. */
  widths?: readonly number[];
}

export function encodeXlsx(table: readonly (readonly string[])[], options: XlsxOptions = {}): Uint8Array {
  const sheetName = esc((options.sheetName ?? 'Tradução').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Planilha');
  const cols = options.widths?.length
    ? `<cols>${options.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = table
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map((v, c) => (v === '' ? '' : `<c r="${columnName(c)}${r + 1}" t="inlineStr"${r === 0 ? ' s="1"' : ' s="2"'}><is><t xml:space="preserve">${esc(v)}</t></is></c>`))
          .join('')}</row>`,
    )
    .join('');
  const sheet = `${XML_HEAD}<worksheet xmlns="${NS_MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`;
  const styles = `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet,
  };
  const zipped: Record<string, Uint8Array> = {};
  // `new Uint8Array`: o fflate trata como pasta o que não for do `Uint8Array` do mesmo contexto (jsdom)
  for (const [name, text] of Object.entries(files)) zipped[name] = new Uint8Array(strToU8(text));
  return zipSync(zipped, { level: 6 });
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('XML inválido dentro do XLSX.');
  return doc;
}

const children = (el: Element, name: string): Element[] => [...el.children].filter((c) => c.localName === name);

/** Texto de um `<si>` ou `<is>`: junta os `<t>` de cada trecho (ignora fonéticos `<rPh>`). */
function richText(el: Element): string {
  let out = '';
  for (const c of el.children) {
    if (c.localName === 't') out += c.textContent ?? '';
    else if (c.localName === 'r') out += children(c, 't').map((t) => t.textContent ?? '').join('');
  }
  return out;
}

/** Lê a primeira planilha como tabela de textos; células vazias viram `''`. */
export function decodeXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('O arquivo não é um XLSX válido.');
  }
  const text = (name: string): string | null => (files[name] ? strFromU8(files[name]) : null);
  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new Error('O arquivo não é um XLSX válido (falta xl/workbook.xml).');
  const firstSheet = [...parseXml(workbook).getElementsByTagName('sheet')][0];
  if (!firstSheet) throw new Error('O XLSX não tem planilhas.');
  let target = 'worksheets/sheet1.xml';
  const rid = firstSheet.getAttribute('r:id') ?? firstSheet.getAttributeNS(NS_REL, 'id');
  const rels = text('xl/_rels/workbook.xml.rels');
  if (rels && rid) {
    const rel = [...parseXml(rels).getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid);
    const t = rel?.getAttribute('Target');
    if (t) target = t.startsWith('/') ? t.slice(4) : t;
  }
  const sheetXml = text(target.startsWith('xl/') ? target : `xl/${target}`);
  if (!sheetXml) throw new Error('O XLSX não tem a planilha esperada.');

  const shared: string[] = [];
  const sharedXml = text('xl/sharedStrings.xml');
  if (sharedXml) for (const si of parseXml(sharedXml).getElementsByTagName('si')) shared.push(richText(si));

  const table: string[][] = [];
  for (const row of parseXml(sheetXml).getElementsByTagName('row')) {
    const cells: string[] = [];
    let next = 0;
    for (const c of children(row, 'c')) {
      const ref = c.getAttribute('r');
      const index = ref ? columnIndex(ref) : next;
      next = index + 1;
      const type = c.getAttribute('t');
      const is = children(c, 'is')[0];
      const v = children(c, 'v')[0]?.textContent ?? '';
      const value = type === 'inlineStr' ? (is ? richText(is) : '') : type === 's' ? (shared[Number(v)] ?? '') : v;
      while (cells.length < index) cells.push('');
      cells[index] = value;
    }
    const rowIndex = Number(row.getAttribute('r') ?? table.length + 1) - 1;
    while (table.length < rowIndex) table.push([]);
    table[rowIndex] = cells;
  }
  const width = Math.max(0, ...table.map((r) => r.length));
  return table.filter((r) => r.some((v) => v !== '')).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
}
