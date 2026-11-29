/// <reference types="node" />
// @vitest-environment node
import { deflateRawSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDocumentStore, type LogicalDocument } from '../document';
import { runCommand } from '../scene-editor/commands';
import { MemoryFs } from '../project-manager/memory-fs';
import { docxXmlToText, readDocxText } from './docx';
import { parseScript } from './parse';
import { importScript, planImport } from './plan';

/** O exemplo do Req §10, palavra por palavra. */
const EXAMPLE = `# Encontro na praia
[cenário: praia de dia]
[música: ondas]
[mostrar: Alice feliz centro]
Alice: Oi! Você é novo por aqui?
O vento sopra do mar.
? Vamos pescar!
? Só quero conversar.
`;

const ALICE = '019a7a00-0bb8-7dc0-b468-e39508f1443d';

function makeDoc(extra: Partial<LogicalDocument> = {}): LogicalDocument {
  return {
    project: {}, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, sets: {}, scenes: {},
    chapters: { ch1: { id: 'ch1', title: 'Capítulo 1' } },
    characters: { [ALICE]: { id: ALICE, key: 'alice', name: 'Alice', expressions: { neutro: 'char/alice/neutro', feliz: 'char/alice/feliz' } } },
    assets: { 'bg/praia_de_dia': { type: 'background', path: 'bg/Praia_de_Dia.png' }, 'music/ondas': { type: 'audio_music', path: 'audio/ondas.ogg' }, 'sfx/click': { type: 'audio_sfx', path: 'audio/click.ogg' } },
    ...extra,
  } as unknown as LogicalDocument;
}
const opts = { chapter: 'ch1', defaultTitle: 'Nova cena' };
const sceneOf = (plan: ReturnType<typeof planImport>) => (plan.operations.find((o) => o.op === 'add' && o.path.startsWith('/scenes/')) as { value: { title: string; chapter: string; nodes: Record<string, unknown>[] } }).value;

describe('parseScript', () => {
  it('lê o exemplo do Req §10', () => {
    const { scenes, warnings } = parseScript(EXAMPLE);
    expect(warnings).toEqual([]);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.title).toBe('Encontro na praia');
    expect(scenes[0]!.items.map((i) => i.kind)).toEqual(['tag', 'tag', 'tag', 'line', 'line', 'choice']);
    expect(scenes[0]!.items[3]).toMatchObject({ speaker: 'Alice', text: 'Oi! Você é novo por aqui?' });
    expect(scenes[0]!.items[4]).toMatchObject({ text: 'O vento sopra do mar.' });
    expect(scenes[0]!.items[4]).not.toHaveProperty('speaker');
    expect(scenes[0]!.items[5]).toMatchObject({ options: ['Vamos pescar!', 'Só quero conversar.'] });
  });

  it('aceita várias cenas, CRLF, BOM e marcações em inglês; avisa de marcação desconhecida', () => {
    const { scenes, warnings } = parseScript('﻿# A\r\n[background: x]\r\n# B\r\nTexto\r\n[efeito: boom]\r\nAlice:\r\n');
    expect(scenes.map((s) => s.title)).toEqual(['A', 'B']);
    expect(scenes[0]!.items[0]).toMatchObject({ kind: 'tag', tag: 'background' });
    expect(warnings.map((w) => [w.row, w.reason])).toEqual([[5, 'unknown_tag'], [6, 'empty_speech']]);
  });

  it('não confunde horário nem frase longa com nome de falante', () => {
    const { scenes } = parseScript('Eram 10:30 da manhã.\nQuando ele chegou, todos olharam e então ela disse: oi');
    expect(scenes[0]!.items.every((i) => i.kind === 'line' && !i.speaker)).toBe(true);
  });

  it('linhas ? separadas por linha em branco viram escolhas separadas', () => {
    const items = parseScript('? a\n? b\n\n? c').scenes[0]!.items;
    expect(items).toHaveLength(2);
  });
});

describe('planImport', () => {
  it('transforma o exemplo numa cena com os nós certos', () => {
    const plan = planImport(makeDoc(), parseScript(EXAMPLE), opts);
    expect(plan.unresolved).toEqual([]);
    const scene = sceneOf(plan);
    expect(scene).toMatchObject({ title: 'Encontro na praia', chapter: 'ch1' });
    expect(scene.nodes.map((n) => n.type)).toEqual(['background', 'audio', 'show', 'line', 'line', 'choice']);
    expect(scene.nodes[0]).toMatchObject({ asset: 'bg/praia_de_dia' });
    expect(scene.nodes[1]).toMatchObject({ action: 'play', channel: 'music', asset: 'music/ondas' });
    expect(scene.nodes[2]).toMatchObject({ character: ALICE, expression: 'feliz', position: 'center' });
    expect(scene.nodes[3]).toMatchObject({ speaker: ALICE, text: 'Oi! Você é novo por aqui?' });
    expect(scene.nodes[4]).not.toHaveProperty('speaker');
    const choice = scene.nodes[5] as { options: { text: string; goto?: string }[] };
    expect(choice.options.map((o) => o.text)).toEqual(['Vamos pescar!', 'Só quero conversar.']);
    expect(choice.options.every((o) => o.goto === undefined)).toBe(true);
    expect(plan.operations.some((o) => o.path.startsWith('/characters/'))).toBe(false);
  });

  it('itens não encontrados viram unresolved (W013), com motivo', () => {
    const plan = planImport(makeDoc({ assets: {} } as never), parseScript(EXAMPLE), opts);
    const scene = sceneOf(plan);
    expect(scene.nodes[0]).toMatchObject({ unresolved: { reason: "Cenário 'praia de dia' não encontrado" } });
    expect(scene.nodes[1]).toMatchObject({ unresolved: { reason: "Música 'ondas' não encontrada" } });
    expect(plan.unresolved.map((u) => u.reason)).toHaveLength(2);
    const bad = planImport(makeDoc(), parseScript('[mostrar: Alice furiosa]\n[mostrar: Zé]\n[esconder: Zé]'), opts);
    expect(bad.unresolved.map((u) => u.reason)).toEqual(["Expressão 'furiosa' não encontrada em Alice", "Personagem 'Zé' não encontrado", "Personagem 'Zé' não encontrado"]);
  });

  it('cria falantes novos só se confirmados; sem confirmação a fala fica incompleta', () => {
    const script = parseScript('Bob: Oi\nBob: Tudo bem?\n[esconder: todos]');
    const yes = planImport(makeDoc(), script, opts);
    expect(yes.newCharacters).toEqual([expect.objectContaining({ name: 'Bob', key: 'bob', create: true })]);
    const created = yes.operations.filter((o) => o.path.startsWith('/characters/'));
    expect(created).toHaveLength(1);
    expect(sceneOf(yes).nodes[0]).toMatchObject({ speaker: (created[0] as { value: { id: string } }).value.id });
    expect(sceneOf(yes).nodes[2]).toMatchObject({ type: 'hide', character: '*' });
    const no = planImport(makeDoc(), script, { ...opts, skipCharacters: new Set(['bob']) });
    expect(no.operations.some((o) => o.path.startsWith('/characters/'))).toBe(false);
    expect(sceneOf(no).nodes[0]).toMatchObject({ unresolved: { reason: "Personagem 'Bob' não foi criado" } });
  });

  it('acha cenário composto (set) e usa o personagem novo em [mostrar]', () => {
    const plan = planImport(makeDoc({ sets: { beach_title: { id: 'beach_title' } } } as never), parseScript('[cenário: beach title]\nBob: Oi\n[mostrar: Bob centro]'), opts);
    const scene = sceneOf(plan);
    expect(scene.nodes[0]).toMatchObject({ set: 'beach_title' });
    expect(scene.nodes[2]).toMatchObject({ type: 'show', position: 'center' });
    expect(scene.nodes[2]).not.toHaveProperty('unresolved');
  });

  it('o comando é um passo de undo só e o resultado é desfeito por inteiro', () => {
    const doc = makeDoc();
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
    runCommand(store, importScript, { script: parseScript(`${EXAMPLE}\n# Outra\nBob: Oi`), options: opts });
    expect(Object.keys(store.getState().doc.scenes)).toHaveLength(2);
    expect(Object.keys(store.getState().doc.characters)).toHaveLength(2);
    store.undo();
    expect(Object.keys(store.getState().doc.scenes)).toHaveLength(0);
    expect(Object.keys(store.getState().doc.characters)).toHaveLength(1);
  });
});

/** Zip mínimo (uma entrada) para testar a leitura de `.docx`. */
function zip(name: string, data: Buffer, method: 0 | 8): Uint8Array {
  const body = method === 8 ? deflateRawSync(data) : data;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(0, 42);
  const offset = local.length + n.length + body.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + n.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([local, n, body, central, n, end]));
}

const para = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const XML = `<?xml version="1.0"?><w:document><w:body>${para('# Encontro na praia')}${para('[cenário: praia de dia]')}<w:p><w:r><w:t>Alice: Tom &amp; Jerry</w:t></w:r><w:r><w:br/></w:r><w:r><w:t>? uma</w:t></w:r></w:p>${para('? duas')}</w:body></w:document>`;

describe('.docx', () => {
  it('extrai um parágrafo por linha e decodifica entidades', () => {
    expect(docxXmlToText(XML)).toBe('# Encontro na praia\n[cenário: praia de dia]\nAlice: Tom & Jerry\n? uma\n? duas');
  });

  it.each([8, 0] as const)('lê o texto de um arquivo zip (método %i) e importa como o texto simples', async (method) => {
    const text = await readDocxText(zip('word/document.xml', Buffer.from(XML), method));
    expect(text).toContain('Alice: Tom & Jerry');
    const plan = planImport(makeDoc(), parseScript(text), opts);
    expect(sceneOf(plan).nodes.map((n) => n.type)).toEqual(['background', 'line', 'choice']);
  });

  it('recusa arquivo que não é docx', async () => {
    await expect(readDocxText(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    await expect(readDocxText(zip('outra.xml', Buffer.from('x'), 0))).rejects.toThrow();
  });
});
