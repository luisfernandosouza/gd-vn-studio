import { describe, expect, it } from 'vitest';
import { createDocumentStore, type Command, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { checkStory, storyFixes } from './story';

type Json = Record<string, unknown>;
const end = (then: unknown): Json => ({ id: 'e', type: 'end', then });
const scene = (id: string, chapter: string | null, nodes: Json[], extra: Json = {}): Json => ({ id, chapter, title: id.toUpperCase(), nodes, ...extra });
function make(chapters: Json[], scenes: Json[], extra: Json = {}): LogicalDocument {
  return {
    project: { chapters: chapters.map((c) => c.id), start_chapter: chapters[0]?.id, ...extra }, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {}, assets: {}, sets: {}, characters: {},
    chapters: Object.fromEntries(chapters.map((c) => [c.id, c])),
    scenes: Object.fromEntries(scenes.map((s) => [s.id, s])),
  } as unknown as LogicalDocument;
}
const codes = (doc: LogicalDocument) => checkStory(doc).map((p) => `${p.code} ${p.where}`);
/** Aplica o primeiro conserto do primeiro aviso e devolve o documento. */
function fixFirst(doc: LogicalDocument): LogicalDocument {
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  const store = createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
  const [fix] = storyFixes(checkStory(doc)[0]!, doc);
  store.run(fix!.command as unknown as Command<unknown>, fix!.args);
  return store.getState().doc;
}

describe('história que nunca toca', () => {
  it('W026: capítulo sem caminho desde o inicial; o conserto liga depois do anterior', () => {
    const doc = make([{ id: 'c1' }, { id: 'c2', next: [{ chapter: 'c1' }] }], []);
    expect(codes(doc)).toEqual(['W026 chapters/c2']);
    const fixed = fixFirst(doc);
    expect(fixed.chapters.c1).toMatchObject({ next: [{ chapter: 'c2', priority: 100 }] });
    expect(codes(fixed)).toEqual([]);
  });

  it('W026 sem conserto automático quando o anterior já segue para outro ou encerra o jogo', () => {
    const doc = make([{ id: 'c1', completion: { on_exhausted: 'end_game' } }, { id: 'c2' }], []);
    expect(storyFixes(checkStory(doc)[0]!, doc)).toEqual([]);
  });

  it('W027: cena "só quando chamada" que nada chama; chamada por outra cena ou por plugin não avisa', () => {
    const manual = { scheduling: { mode: 'manual' } };
    const chapters = [{ id: 'c1' }];
    expect(codes(make(chapters, [scene('a', 'c1', [end({ scene: 'a' })], manual)]))).toEqual(['W027 scenes/a/scheduling']);
    expect(codes(make(chapters, [scene('a', 'c1', [end('schedule')], manual), scene('b', 'c1', [end({ scene: 'a' })])]))).toEqual([]);
    const doc = make(chapters, [scene('a', 'c1', [end('schedule')], manual)]);
    expect(codes({ ...doc, plugins: { x: { config: { scene: 'a' } } } } as never)).toEqual([]);
    expect(codes(make([{ id: 'c1', entry_scene: 'a' }], [scene('a', 'c1', [end('schedule')], manual)]))).toEqual([]);
  });

  it('W028: abertura que sempre encerra o jogo com mais história no capítulo', () => {
    const chapters = [{ id: 'c1', entry_scene: 'a' }];
    const other = scene('b', 'c1', [end('schedule')]);
    const doc = make(chapters, [scene('a', 'c1', [{ id: 'l', type: 'line', text: 'oi' }, end('end_game')]), other]);
    expect(codes(doc)).toEqual(['W028 scenes/a']);
    expect(codes(fixFirst(doc))).toEqual([]);
    // sozinha, encerrar é o certo
    expect(codes(make(chapters, [scene('a', 'c1', [end('end_game')])]))).toEqual([]);
    // um dos caminhos volta à seleção
    const choice = { id: 'c', type: 'choice', options: [{ id: 'x', text: 'x', goto: 'e' }, { id: 'y', text: 'y', goto: 'f' }] };
    expect(codes(make(chapters, [scene('a', 'c1', [choice, end('end_game'), { id: 'f', type: 'end', then: 'schedule' }]), other]))).toEqual([]);
  });

  it('W028: um final do jogo não é trocado pelo conserto', () => {
    const doc = make([{ id: 'c1', entry_scene: 'a' }], [scene('a', 'c1', [{ ...end('end_game'), ending: 'bom' }]), scene('b', 'c1', [end('schedule')])]);
    expect(storyFixes(checkStory(doc)[0]!, doc)).toEqual([]);
  });

  it('W029: conclusão só com grupos vazios', () => {
    const doc = make([{ id: 'c1', completion: { conditions: [{ all: [{ all: [] }] }] } }], []);
    expect(codes(doc)).toEqual(['W029 chapters/c1/completion']);
    expect(codes(fixFirst(doc))).toEqual([]);
    expect(codes(make([{ id: 'c1', completion: { conditions: [{ all: [] }, { variable: 'global.x', operator: 'equals', value: 1 }] } }], []))).toEqual([]);
  });
});
