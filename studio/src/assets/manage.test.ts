import { describe, expect, it } from 'vitest';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { assetUsages, groupUsages, idForType, removeAsset, renameAssetId, replaceAssetFile, retypeAsset, retypeOptions, validateNewId, validateReplacement } from './manage';

const ROOT = '/p';
function makeStore(fs = new MemoryFs()): DocumentStore {
  const doc = {
    project: { chapters: ['c1'], title: 'x', endings: [{ id: 'bom', title: 'Bom', image: 'img/logo' }] }, variables: {}, theme: { logo: 'img/logo', sounds: { click: 'sfx/waves' } }, plugins: {}, ui: { menu: { id: 'menu', background: 'bg/praia' } }, locales: {}, sets: {}, characters: {},
    assets: {
      'bg/praia': { path: 'backgrounds/praia.png', type: 'background', hash: 'abc', gallery: true, gallery_order: 0 },
      'bg/praia_safe': { path: 'backgrounds/praia_safe.png', type: 'background' },
      'sfx/waves': { path: 'audio/sfx/waves.ogg', type: 'audio_sfx' },
      'img/logo': { path: 'images/logo.png', type: 'image', censored: { replace_with: 'img/logo2' } },
      'img/logo2': { path: 'images/logo2.png', type: 'image' },
      'char/ana': { path: 'sprites/ana.png', type: 'sprite', anchor: [0.5, 0.9], scale: 2 },
    },
    chapters: { c1: { id: 'c1', title: 'Um' } },
    scenes: {
      s1: { id: 's1', chapter: 'c1', title: 'A', nodes: [{ id: 'n1', type: 'background', asset: 'bg/praia' }, { id: 'n2', type: 'play', asset: 'sfx/waves' }, { id: 'n3', type: 'text', text: 'bg/praia é só texto parecido' }] },
      s2: { id: 's2', chapter: 'c1', title: 'B', nodes: [{ id: 'n1', type: 'background', asset: 'bg/praia' }] },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs, root: ROOT, doc, disk, saveDelayMs: 1e9 });
}
const doc = (s: DocumentStore) => s.getState().doc as LogicalDocument & { assets: Record<string, Record<string, unknown>> };

describe('usos', () => {
  it('acha onde o asset é citado, em cenas, telas e como substituto censurado', () => {
    const s = makeStore();
    const usages = assetUsages(s.getState().doc, 'bg/praia');
    expect(usages.map((u) => u.pointer).sort()).toEqual(['/scenes/s1/nodes/0/asset', '/scenes/s2/nodes/0/asset', '/ui/menu/background']);
    expect(groupUsages(usages)).toEqual([
      { owner: 'scenes/s1', count: 1 },
      { owner: 'scenes/s2', count: 1 },
      { owner: 'ui/menu', count: 1 },
    ]);
    expect(assetUsages(s.getState().doc, 'img/logo2').map((u) => u.pointer)).toEqual(['/assets/img~1logo/censored/replace_with']);
    expect(assetUsages(s.getState().doc, 'img/logo').map((u) => u.pointer).sort()).toEqual(['/project/endings/0/image', '/theme/logo']);
  });
});

describe('só conta o que o validador trata como referência (#354)', () => {
  function tricky(): DocumentStore {
    const s = makeStore();
    s.applyEdit(
      [
        { op: 'add', path: '/assets/logo', value: { path: 'images/l.png', type: 'image' } },
        { op: 'add', path: '/ui/hud', value: { id: 'hud', elements: [{ id: 'logo', type: 'image', asset: 'logo' }, { id: 'b', type: 'button', label: 'logo', text: 'logo', value: 'logo' }] } },
        { op: 'add', path: '/scenes/s3', value: { id: 's3', chapter: 'c1', title: 'logo', nodes: [{ id: 'n1', type: 'line', text: 'logo', speaker: null }, { id: 'n2', type: 'background', asset: 'logo' }, { id: 'n3', type: 'line', text: 'x', voice: 'logo' }] } },
        { op: 'add', path: '/characters/ana', value: { id: 'ana', key: 'ana', name: 'logo', expressions: { normal: 'logo' }, voice: { blip: 'logo' } } },
        { op: 'add', path: '/project/content_filter', value: { placeholder: 'logo' } },
      ],
      { label: 'x' },
    );
    return s;
  }
  it('id, label, text e value iguais ao ID não são usos', () => {
    const pointers = assetUsages(tricky().getState().doc, 'logo').map((u) => u.pointer).sort();
    expect(pointers).toEqual([
      '/characters/ana/expressions/normal',
      '/characters/ana/voice/blip',
      '/project/content_filter/placeholder',
      '/scenes/s3/nodes/1/asset',
      '/scenes/s3/nodes/2/voice',
      '/ui/hud/elements/0/asset',
    ]);
  });
  it('renomear não mexe no id do elemento, no rótulo, nas falas nem no título', () => {
    const s = tricky();
    s.run(renameAssetId, { id: 'logo', to: 'img/marca' });
    const d = s.getState().doc as unknown as { ui: { hud: { elements: Record<string, unknown>[] } }; scenes: { s3: { title: string; nodes: Record<string, unknown>[] } }; characters: { ana: Record<string, unknown> } };
    expect(d.ui.hud.elements[0]).toMatchObject({ id: 'logo', asset: 'img/marca' });
    expect(d.ui.hud.elements[1]).toMatchObject({ label: 'logo', text: 'logo', value: 'logo' });
    expect(d.scenes.s3.title).toBe('logo');
    expect(d.scenes.s3.nodes[0]).toMatchObject({ text: 'logo' });
    expect(d.scenes.s3.nodes[1]).toMatchObject({ asset: 'img/marca' });
    expect(d.scenes.s3.nodes[2]).toMatchObject({ voice: 'img/marca', text: 'x' });
    expect(d.characters.ana).toMatchObject({ name: 'logo', expressions: { normal: 'img/marca' }, voice: { blip: 'img/marca' } });
    expect((s.getState().doc.project as { content_filter: { placeholder: string } }).content_filter.placeholder).toBe('img/marca');
  });
});

describe('renomear ID', () => {
  it('troca o ID no registro e em todo uso, num passo de undo', () => {
    const s = makeStore();
    s.run(renameAssetId, { id: 'bg/praia', to: 'bg/beira_mar' });
    const d = doc(s);
    expect(d.assets['bg/praia']).toBeUndefined();
    expect(d.assets['bg/beira_mar']?.path).toBe('backgrounds/praia.png');
    expect(assetUsages(d, 'bg/praia')).toEqual([]);
    expect(assetUsages(d, 'bg/beira_mar')).toHaveLength(3);
    expect((d.scenes.s1 as { nodes: { text?: string }[] }).nodes[2]?.text).toBe('bg/praia é só texto parecido');
    s.undo();
    expect(doc(s).assets['bg/praia']).toBeDefined();
    expect(assetUsages(doc(s), 'bg/praia')).toHaveLength(3);
  });
  it('atualiza o substituto censurado e recusa ID inválido ou repetido', () => {
    const s = makeStore();
    s.run(renameAssetId, { id: 'img/logo2', to: 'img/logo_safe' });
    expect(doc(s).assets['img/logo']?.censored).toEqual({ replace_with: 'img/logo_safe' });
    expect(validateNewId(s.getState().doc, 'bg/praia', 'Bg Praia')).toMatch(/minúscula|lowercase/i);
    expect(validateNewId(s.getState().doc, 'bg/praia', 'sfx/waves')).not.toBeNull();
    expect(() => s.run(renameAssetId, { id: 'bg/praia', to: 'sfx/waves' })).toThrow();
  });
});

describe('apagar', () => {
  it('remove só o registro e o undo devolve', () => {
    const s = makeStore();
    s.run(removeAsset, { id: 'sfx/waves' });
    expect(doc(s).assets['sfx/waves']).toBeUndefined();
    s.undo();
    expect(doc(s).assets['sfx/waves']).toBeDefined();
  });
});

describe('trocar tipo', () => {
  it('música importada como efeito vira música, com o ID e os usos acompanhando', () => {
    const s = makeStore();
    expect(retypeOptions('audio_sfx').sort()).toEqual(['audio_music', 'audio_voice']);
    expect(idForType(s.getState().doc, 'sfx/waves', 'audio_music')).toBe('music/waves');
    s.run(retypeAsset, { id: 'sfx/waves', type: 'audio_music', renameId: true });
    const d = doc(s);
    expect(d.assets['sfx/waves']).toBeUndefined();
    expect(d.assets['music/waves']).toMatchObject({ type: 'audio_music', path: 'audio/sfx/waves.ogg' });
    expect(assetUsages(d, 'music/waves').map((u) => u.pointer).sort()).toEqual(['/scenes/s1/nodes/1/asset', '/theme/sounds/click']);
    s.undo();
    expect(doc(s).assets['sfx/waves']?.type).toBe('audio_sfx');
  });
  it('sem renomear, só muda o tipo; sair de sprite tira âncora e escala; sair da galeria tira a ordem', () => {
    const s = makeStore();
    s.run(retypeAsset, { id: 'char/ana', type: 'image' });
    expect(doc(s).assets['char/ana']).toEqual({ path: 'sprites/ana.png', type: 'image' });
    s.run(retypeAsset, { id: 'bg/praia', type: 'sprite' });
    expect(doc(s).assets['bg/praia']).toMatchObject({ type: 'sprite' });
    expect(doc(s).assets['bg/praia']?.gallery).toBeUndefined();
  });
  it('recusa trocar entre tipos de arquivo diferentes e o que quebraria o substituto censurado', () => {
    const s = makeStore();
    expect(() => s.run(retypeAsset, { id: 'sfx/waves', type: 'image' })).toThrow();
    expect(() => s.run(retypeAsset, { id: 'img/logo2', type: 'background' })).toThrow();
  });
});

describe('trocar arquivo', () => {
  it('valida a extensão pelo tipo do asset', () => {
    expect(validateReplacement('background', '/x/a.PNG')).toBeNull();
    expect(validateReplacement('background', '/x/a.ogg')).not.toBeNull();
    expect(validateReplacement('audio_music', '/x/a.mp3')).toBeNull();
  });
  it('mesma extensão: sobrescreve o arquivo e mantém o path', async () => {
    const fs = new MemoryFs();
    const s = makeStore(fs);
    await fs.writeText(`${ROOT}/assets/backgrounds/praia.png`, 'velho');
    await fs.writeText('/dl/nova.png', 'novo');
    await replaceAssetFile(fs, ROOT, s, 'bg/praia', '/dl/nova.png');
    expect(await fs.readText(`${ROOT}/assets/backgrounds/praia.png`)).toBe('novo');
    expect(doc(s).assets['bg/praia']?.path).toBe('backgrounds/praia.png');
    expect(doc(s).assets['bg/praia']?.hash).toBeUndefined();
  });
  it('outra extensão: grava o novo, atualiza o path e apaga o antigo', async () => {
    const fs = new MemoryFs();
    const s = makeStore(fs);
    await fs.writeText(`${ROOT}/assets/audio/sfx/waves.ogg`, 'velho');
    await fs.writeText('/dl/ondas.mp3', 'novo');
    await replaceAssetFile(fs, ROOT, s, 'sfx/waves', '/dl/ondas.mp3');
    expect(doc(s).assets['sfx/waves']?.path).toBe('audio/sfx/waves.mp3');
    expect(await fs.exists(`${ROOT}/assets/audio/sfx/waves.ogg`)).toBe(false);
    expect(await fs.readText(`${ROOT}/assets/audio/sfx/waves.mp3`)).toBe('novo');
  });
  it('recusa arquivo de outro tipo sem tocar em nada', async () => {
    const fs = new MemoryFs();
    const s = makeStore(fs);
    await fs.writeText('/dl/x.png', 'img');
    await expect(replaceAssetFile(fs, ROOT, s, 'sfx/waves', '/dl/x.png')).rejects.toThrow();
    expect(await fs.exists(`${ROOT}/assets/audio/sfx/waves.png`)).toBe(false);
  });
});
