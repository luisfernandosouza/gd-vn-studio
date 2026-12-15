import type { LogicalDocument } from '../document';

/**
 * Projeto sintético para medir desempenho (F6.1, #327): 200 cenas, 10 mil falas e 300 assets por padrão, com
 * uma cena de 500 passos para medir a digitação. Determinístico (sem acaso), com UUIDs únicos, e válido o bastante
 * para o Content Validator trabalhar de verdade.
 */
export interface SyntheticSize {
  chapters: number;
  scenes: number;
  /** Falas no projeto inteiro (a cena grande conta nelas). */
  lines: number;
  assets: number;
  /** Passos da cena grande (a primeira). */
  bigScene: number;
}

export const DEFAULT_SIZE: SyntheticSize = { chapters: 10, scenes: 200, lines: 10_000, assets: 300, bigScene: 500 };

let counter = 0;
const uuid = (): string => `019a7a00-${(counter++ >> 12).toString(16).padStart(4, '0')}-7000-8000-${(counter).toString(16).padStart(12, '0')}`;

const ASSET_TYPES = ['background', 'sprite', 'image', 'audio_music', 'audio_sfx', 'audio_voice'] as const;
const DIR = { background: 'backgrounds', sprite: 'sprites', image: 'images', audio_music: 'audio/music', audio_sfx: 'audio/sfx', audio_voice: 'audio/voice' } as const;
const EXT = (t: string): string => (t.startsWith('audio') ? 'ogg' : 'png');
const PREFIX = { background: 'bg', sprite: 'char', image: 'img', audio_music: 'music', audio_sfx: 'sfx', audio_voice: 'voice' } as const;

const SENTENCES = [
  'O vento da tarde trazia o cheiro do mar.',
  'Você tem certeza de que quer ir até lá?',
  'Ninguém havia passado por aquela estrada em anos.',
  'Ela sorriu, mas o olhar dizia outra coisa.',
  'Preciso de um tempo para pensar no que aconteceu.',
];

/** Documento lógico sintético; `base` fornece o esqueleto válido de um projeto novo (projeto, tema, variáveis). */
export function makeSyntheticDocument(base: LogicalDocument, size: SyntheticSize = DEFAULT_SIZE): LogicalDocument {
  counter = 0;
  const doc = structuredClone(base) as LogicalDocument;
  doc.chapters = {};
  doc.scenes = {};
  doc.characters = {};
  doc.assets = {};

  const speakers: string[] = [];
  for (let i = 0; i < 5; i++) {
    const id = uuid();
    speakers.push(id);
    doc.characters[id] = { id, key: `pessoa_${i}`, name: `Pessoa ${i}`, expressions: {} } as never;
  }
  const bgs: string[] = [];
  for (let i = 0; i < size.assets; i++) {
    const type = ASSET_TYPES[i % ASSET_TYPES.length] as (typeof ASSET_TYPES)[number];
    const id = `${PREFIX[type]}/asset_${i}`;
    (doc.assets as Record<string, unknown>)[id] = { path: `${DIR[type]}/asset_${i}.${EXT(type)}`, type };
    if (type === 'background') bgs.push(id);
  }
  const chapterIds: string[] = [];
  for (let c = 0; c < size.chapters; c++) {
    const id = uuid();
    chapterIds.push(id);
    doc.chapters[id] = { id, title: `Capítulo ${c + 1}` } as never;
  }
  (doc.project as Record<string, unknown>).chapters = chapterIds;
  (doc.project as Record<string, unknown>).start_chapter = chapterIds[0];

  const smallLines = Math.max(1, Math.round((size.lines - size.bigScene) / Math.max(1, size.scenes - 1)));
  for (let s = 0; s < size.scenes; s++) {
    const id = uuid();
    const lines = s === 0 ? size.bigScene : smallLines;
    const nodes: Record<string, unknown>[] = [{ id: uuid(), type: 'background', asset: bgs[s % bgs.length] }];
    for (let l = 0; l < lines; l++) {
      nodes.push({ id: uuid(), type: 'line', speaker: speakers[l % speakers.length], text: `${SENTENCES[(s + l) % SENTENCES.length]} (${s}.${l})` });
    }
    nodes.push({ id: uuid(), type: 'end' });
    doc.scenes[id] = { id, chapter: chapterIds[s % chapterIds.length], title: `Cena ${s + 1}`, nodes } as never;
  }
  return doc;
}

/** Primeira cena (a de 500 passos) e o id da primeira fala dela. */
export function bigSceneOf(doc: LogicalDocument): { sceneId: string; nodeId: string } {
  const sceneId = Object.keys(doc.scenes)[0] as string;
  const nodes = (doc.scenes[sceneId] as unknown as { nodes: { id: string; type: string }[] }).nodes;
  return { sceneId, nodeId: nodes.find((n) => n.type === 'line')!.id };
}
