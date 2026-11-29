/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createDocumentStore, loadLogicalDocument, type DocumentStore } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { decodeCsv, encodeCsv } from './csv';
import { markupError } from './markup';
import { buildRows, COLUMNS, importTranslation, parseTable, planImport, toTable, translationProgress } from './sheet';
import { sha256Hex, sourceHash } from './sha256';
import { collectSourceTexts } from './source-texts';
import { exportSheet, planSheetImport } from './transfer';
import { decodeXlsx, encodeXlsx } from './xlsx';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function demo(): Promise<{ fs: MemoryFs; store: DocumentStore }> {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, '/demo');
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const opened = await openProject(fs, '/demo');
  if (opened.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  return { fs, store: createDocumentStore({ fs, root: '/demo', doc, disk, saveDelayMs: 1e9 }) };
}

const sceneId = '019a7a00-1388-7f6b-b667-94bbd1305982';
const lineKey = `${sceneId}/019a7a00-3a98-732b-89dd-170487226b34`;

describe('source_hash (Data Model §9)', () => {
  it('SHA-256 correto', () => {
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    const long = new TextEncoder().encode('a'.repeat(1000));
    expect(sha256Hex(long)).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });

  it('usa os 16 primeiros hex do texto em NFC e sem espaços nas pontas', () => {
    expect(sourceHash('Olá, mundo!')).toBe('9583b013baa520d3');
    expect(sourceHash('  Olá, mundo! \n')).toBe('9583b013baa520d3');
  });
});

describe('marcação (Data Model §9.1)', () => {
  it('aceita marcas equilibradas e colchetes literais', () => {
    expect(markupError('[b]oi[/b] [color=#ff00aa]x[/color] [pause=0.5] [speed=2]rápido[/speed] [[literal]]')).toBeNull();
  });
  it('recusa marca desconhecida, parâmetro inválido e desequilíbrio', () => {
    expect(markupError('[u]x[/u]')).toMatch(/desconhecida/);
    expect(markupError('[color=azul]x[/color]')).toMatch(/parâmetro/);
    expect(markupError('[pause=abc]')).toMatch(/parâmetro/);
    expect(markupError('[pause=11]')).toMatch(/parâmetro/);
    expect(markupError('[speed=0]x[/speed]')).toMatch(/parâmetro/);
    expect(markupError('[b]x')).toMatch(/sem fechamento/);
    expect(markupError('x[/b]')).toMatch(/sem abertura/);
    expect(markupError('[b][i]x[/b][/i]')).toMatch(/sem abertura/);
  });
});

describe('CSV e XLSX', () => {
  const table = [
    ['chave', 'texto', 'obs'],
    ['a/b', 'com "aspas", vírgula\ne quebra de linha', ''],
    ['c/d', '  espaços  ', '日本語 ✓ & <tags>'],
  ];
  it('CSV: ida e volta, BOM e CRLF', () => {
    const text = encodeCsv(table);
    expect(text.startsWith('﻿')).toBe(true);
    expect(decodeCsv(text)).toEqual(table);
  });
  it('CSV: aceita ponto e vírgula do Excel em português e linhas em branco', () => {
    expect(decodeCsv('chave;tradução\r\na;"x;y"\r\n\r\nb;z\r\n')).toEqual([['chave', 'tradução'], ['a', 'x;y'], ['b', 'z']]);
  });
  it('XLSX: ida e volta', () => {
    expect(decodeXlsx(encodeXlsx(table, { widths: [10, 20, 20] }))).toEqual(table);
  });
  it('XLSX: lê sharedStrings e células puladas, como o Excel grava', () => {
    const files = {
      '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>chave</t></si><si><r><t>tra</t></r><r><t>dução</t></r></si><si><t>k1</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row></sheetData></worksheet>',
    };
    const zipped = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(strToU8(v))])));
    expect(decodeXlsx(zipped)).toEqual([['chave', '', 'tradução'], ['k1', '42', '']]);
  });
  it('XLSX: recusa arquivo que não é XLSX', () => {
    expect(() => decodeXlsx(new Uint8Array([1, 2, 3]))).toThrow(/XLSX/);
  });
});

describe('planilha da demo', () => {
  it('lista os textos na ordem de leitura, com contexto', async () => {
    const { store } = await demo();
    const sources = collectSourceTexts(store.getState().doc);
    expect(sources[0]).toMatchObject({ key: 'project/title', text: 'Seaside Story' });
    expect(sources.map((s) => s.key)).toContain(lineKey);
    const line = sources.find((s) => s.key === lineKey)!;
    expect(line.context.split(' › ')).toEqual(['Rumo à praia', 'Encontro no trem', 'Alice']);
    expect(line.markup).toBe(true);
    expect(sources.some((s) => s.key.startsWith('chapter/'))).toBe(true);
    expect(sources.some((s) => s.key.startsWith('ending/festival_ending/'))).toBe(true);
    expect(sources.some((s) => s.key.startsWith('ui/title/'))).toBe(true);
    expect(sources.some((s) => s.key.endsWith('/censored'))).toBe(true);
    expect(new Set(sources.map((s) => s.key)).size).toBe(sources.length);
  });

  it('marca status: rascunho, revisada e desatualizada (calculada pelo source_hash)', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const rows = buildRows(doc, 'en');
    expect(rows.map((r) => r.key)).toEqual(collectSourceTexts(doc).map((s) => s.key));
    const reviewed = rows.find((r) => r.translation === 'I just want to talk.')!;
    expect(reviewed.status).toBe('revisada');
    expect(rows.find((r) => r.key === lineKey)!.status).toBe('rascunho');
    const sourceLine = rows.find((r) => r.key === lineKey)!;
    store.applyEdit([{ op: 'add', path: `/locales/en/${lineKey.replace(/\//g, '~1')}`, value: { text: 'Hi!', source_hash: 'deadbeefdeadbeef' } }], { label: 't' });
    const after = buildRows(store.getState().doc, 'en').find((r) => r.key === lineKey)!;
    expect(after.status).toBe('desatualizada');
    expect(after.hash).toBe(sourceLine.hash);
    expect(() => buildRows(doc, 'pt-BR')).toThrow(/idioma-fonte/);
  });

  it('aceite: exporta e reimporta a demo em XLSX e em CSV', async () => {
    for (const format of ['xlsx', 'csv'] as const) {
      const { fs, store } = await demo();
      const fsFiles = async () => fs.files.keys();
      const doc = store.getState().doc;
      const out = exportSheet(doc, 'en', format);
      expect(out.fileName).toBe(`traducao-seaside-story-en.${format}`);
      const bytes = typeof out.data === 'string' ? new TextEncoder().encode(out.data) : out.data;

      // o tradutor preenche a coluna "tradução" de todas as linhas
      const table = format === 'csv' ? decodeCsv(new TextDecoder().decode(bytes)) : decodeXlsx(bytes);
      expect(table[0]).toEqual([...COLUMNS]);
      expect(table.length - 1).toBe(out.rows);
      const filled = table.map((r, i) => (i === 0 ? r : [r[0]!, r[1]!, r[2]!, `EN: ${r[2]!}`, r[4]!, r[5]!]));
      const sheet = format === 'csv' ? new TextEncoder().encode(encodeCsv(filled)) : encodeXlsx(filled);

      const plan = planSheetImport(doc, 'en', sheet);
      expect(plan.summary).toMatchObject({ stale: 0, orphans: 0, invalidMarkup: 0 });
      expect(plan.summary.added + plan.summary.changed + plan.summary.unchanged).toBe(out.rows);
      store.run(importTranslation, { lang: 'en', entries: plan.entries });

      const strings = store.getState().doc.locales.en!;
      const sources = collectSourceTexts(store.getState().doc);
      for (const s of sources) {
        const entry = strings[s.key] as { text: string; source_hash: string };
        expect(entry.text).toBe(`EN: ${s.text}`);
        expect(entry.source_hash).toBe(sourceHash(s.text));
      }
      expect(translationProgress(store.getState().doc, 'en')).toMatchObject({ missing: 0, stale: 0 });

      // gravado em locales/en/ e desfeito num passo só
      await store.flush();
      expect(store.getState().saveStatus).toBe('saved');
      expect([...(await fsFiles())].some((f) => f.startsWith('/demo/locales/en/'))).toBe(true);
      store.undo();
      expect(Object.keys(store.getState().doc.locales.en!).length).toBeLessThan(sources.length);
      await store.dispose();
    }
  });
});

describe('importação (Req §9)', () => {
  const optKey = `${sceneId}/019a7a00-4268-71d6-977e-cf1637d45f1b/019a7a00-4650-7571-a41a-c83fdebea0ae`;

  it('detecta linhas desatualizadas por source_hash, órfãs e com marcação inválida; grava o resto', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const rows = buildRows(doc, 'en');
    const base = (key: string) => rows.find((r) => r.key === key)!;
    const sheet = [
      { ...base(lineKey), translation: 'Hello! [b]Nice[/b] to meet you, {global.player_money}', status: 'revisada' as const },
      { ...base(optKey), translation: 'Let us go fishing [b]now', status: 'rascunho' as const }, // [b] sem fechamento
      { key: 'project/title', translation: 'Seaside Tale', status: 'rascunho' as const, hash: 'ffffffffffffffff' }, // texto-fonte mudou
      { key: `${sceneId}/00000000-0000-7000-8000-000000000000`, translation: 'x', status: 'rascunho' as const, hash: base(lineKey).hash },
      { ...base(`${sceneId}/019a7a00-4268-71d6-977e-cf1637d45f1b/019a7a00-4e20-7121-8b7a-3686b62d8686`), translation: '', status: 'rascunho' as const },
    ];
    const plan = planImport(doc, 'en', sheet);
    expect(plan.summary).toEqual({ added: 0, changed: 1, unchanged: 0, stale: 1, orphans: 1, invalidMarkup: 1, empty: 1 });
    expect(Object.keys(plan.entries)).toEqual([lineKey]);
    expect(plan.entries[lineKey]).toEqual({ text: 'Hello! [b]Nice[/b] to meet you, {global.player_money}', source_hash: base(lineKey).hash, status: 'reviewed' });
    expect(plan.problems.map((p) => p.kind).sort()).toEqual(['markup', 'orphan', 'stale']);
  });

  it('o texto original mudar depois da exportação marca a linha como desatualizada', async () => {
    const { store } = await demo();
    const exported = exportSheet(store.getState().doc, 'en', 'xlsx');
    const table = decodeXlsx(exported.data as Uint8Array).map((r) => [...r]);
    const row = table.find((r) => r[0] === 'project/title')!;
    row[3] = 'Seaside Story (EN)';
    store.applyEdit([{ op: 'replace', path: '/project/title', value: 'Seaside Story 2' }], { label: 'renomear', autoTest: true });
    const plan = planSheetImport(store.getState().doc, 'en', encodeXlsx(table));
    expect(plan.summary.stale).toBe(1);
    expect(plan.entries['project/title']).toBeUndefined();
  });

  it('a mesma planilha reimportada não altera nada; mudar uma tradução conta como alterada', async () => {
    const { store } = await demo();
    const doc = store.getState().doc;
    const rows = buildRows(doc, 'en').map((r) => ({ ...r, translation: r.translation || `EN ${r.source}` }));
    store.run(importTranslation, { lang: 'en', entries: planImport(doc, 'en', rows).entries });
    const again = planImport(store.getState().doc, 'en', buildRows(store.getState().doc, 'en'));
    expect(again.summary).toMatchObject({ added: 0, changed: 0, stale: 0 });
    expect(Object.keys(again.entries)).toEqual([]);
    const edited = buildRows(store.getState().doc, 'en');
    edited[0]!.translation = 'Seaside Tale';
    expect(planImport(store.getState().doc, 'en', edited).summary.changed).toBe(1);
  });

  it('linha ainda marcada "desatualizada" e sem mudança de texto continua desatualizada', async () => {
    const { store } = await demo();
    store.applyEdit([{ op: 'add', path: '/locales/en/project~1title', value: { text: 'Old', source_hash: '0000000000000000' } }], { label: 't' });
    const rows = buildRows(store.getState().doc, 'en');
    expect(rows[0]).toMatchObject({ key: 'project/title', status: 'desatualizada', translation: 'Old' });
    expect(planImport(store.getState().doc, 'en', rows).summary.stale).toBe(1);
    rows[0]!.translation = 'New';
    expect(planImport(store.getState().doc, 'en', rows).summary).toMatchObject({ stale: 0, changed: 1 });
  });

  it('idioma novo entra em project.locales e vira arquivo em locales/<lang>/', async () => {
    const { fs, store } = await demo();
    const doc = store.getState().doc;
    const rows = buildRows(doc, 'ko').map((r) => ({ ...r, translation: `KO ${r.source}` }));
    store.run(importTranslation, { lang: 'ko', entries: planImport(doc, 'ko', rows).entries });
    expect(store.getState().doc.project.locales).toEqual(['pt-BR', 'en', 'ko']);
    await store.flush();
    const files = [...fs.files.keys()].filter((f) => f.startsWith('/demo/locales/ko/'));
    expect(files.some((f) => f.endsWith(`/scenes/${sceneId}.json`))).toBe(true);
    expect(files).toContain('/demo/locales/ko/project.json');
    const scene = JSON.parse(fs.files.get(`/demo/locales/ko/scenes/${sceneId}.json`)!);
    expect(scene.strings[lineKey].source_hash).toBe(sourceHash(collectSourceTexts(doc).find((s) => s.key === lineKey)!.text));
    store.undo();
    expect(store.getState().doc.project.locales).toEqual(['pt-BR', 'en']);
    expect(store.getState().doc.locales.ko).toBeUndefined();
    await store.dispose();
  });

  it('recusa planilha sem as colunas esperadas', () => {
    expect(() => parseTable([['a', 'b'], ['1', '2']])).toThrow(/não tem a coluna/);
    expect(toTable([])[0]).toEqual([...COLUMNS]);
  });
});
