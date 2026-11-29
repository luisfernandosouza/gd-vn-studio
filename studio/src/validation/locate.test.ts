import { describe, expect, it } from 'vitest';
import type { LogicalDocument } from '../document';
import type { FileIndex } from './files';
import { describePlace, friendlyMessage, locate } from './locate';

const doc = {
  project: { theme: 'theme.json' },
  plugins: { 'vnstudio.fishing': {} },
  scenes: { s1: { id: 's1', title: 'Praia', nodes: [{ id: 'a' }, { id: 'b' }] } },
  chapters: { c1: { id: 'c1', title: 'Chegada' } },
  characters: { p1: { id: 'p1', name: 'Alice' } },
} as unknown as LogicalDocument;
const index: FileIndex = {
  byPath: new Map([
    ['scenes/ch01/praia.json', { kind: 'scenes', id: 's1' }],
    ['ui/title.json', { kind: 'ui', id: 'title' }],
    ['sets/beach.json', { kind: 'sets', id: 'beach' }],
  ]),
};
const at = (where: string) => locate(where, '/p', index, doc);

describe('locate: do "onde" do validador ao ponto do documento', () => {
  it('passos, telas, cenários e entidades', () => {
    expect(at('scenes/ch01/praia.json#b')).toEqual({ kind: 'scene', sceneId: 's1', nodeId: 'b' });
    expect(at('scenes/ch01/praia.json')).toEqual({ kind: 'scene', sceneId: 's1' });
    expect(at('ui/title.json#btn_new')).toEqual({ kind: 'ui', screenId: 'title', elementId: 'btn_new' });
    expect(at('sets/beach.json#boat')).toEqual({ kind: 'set', setId: 'beach', hotspotId: 'boat' });
    expect(at('chapters/c1')).toEqual({ kind: 'chapter', chapterId: 'c1' });
    expect(at('characters/p1')).toEqual({ kind: 'character', characterId: 'p1' });
  });

  it('variáveis, arquivos, plugins, projeto e tema', () => {
    expect(at('variables/global.money')).toEqual({ kind: 'variable', key: 'global.money' });
    expect(at('assets.json/bg_beach')).toEqual({ kind: 'asset', assetId: 'bg_beach' });
    expect(at('assets.json#bg_beach')).toEqual({ kind: 'asset', assetId: 'bg_beach' });
    expect(at('plugins.json/vnstudio.fishing')).toEqual({ kind: 'plugin', pluginId: 'vnstudio.fishing' });
    expect(at('vnstudio.fishing/runtime/src/x.gd:3')).toEqual({ kind: 'plugin', pluginId: 'vnstudio.fishing' });
    expect(at('project.json/build')).toEqual({ kind: 'project', section: 'build' });
    expect(at('theme.json/styles/primary')).toEqual({ kind: 'theme' });
    expect(at('locales/en')).toEqual({ kind: 'locale', lang: 'en' });
  });

  it('caminho absoluto de erro de schema (S000) vira o arquivo da entidade', () => {
    expect(at('/p/scenes/ch01/praia.json')).toEqual({ kind: 'scene', sceneId: 's1' });
    expect(at('/p/project.json')).toEqual({ kind: 'project' });
  });

  it('o que não tem dono vira { kind: file }', () => {
    expect(at('algo/estranho.txt')).toEqual({ kind: 'file', path: 'algo/estranho.txt' });
  });
});

describe('describePlace e friendlyMessage', () => {
  it('descreve com títulos e nomes, nunca ids', () => {
    expect(describePlace({ kind: 'scene', sceneId: 's1', nodeId: 'b' }, doc)).toBe('o passo 2 da cena “Praia”');
    expect(describePlace({ kind: 'chapter', chapterId: 'c1' }, doc)).toBe('o capítulo “Chegada”');
    expect(describePlace({ kind: 'character', characterId: 'p1' }, doc)).toBe('o personagem “Alice”');
  });

  it('põe o lugar na frase: maiúscula no começo, contração no meio', () => {
    const place = 'o passo 2 da cena “Praia”';
    expect(friendlyMessage('scenes/x.json#b usa a variável "money", que não existe.', 'scenes/x.json#b', place)).toBe(
      'O passo 2 da cena “Praia” usa a variável "money", que não existe.',
    );
    expect(friendlyMessage('Um passo em scenes/x.json leva a outro apagado.', 'scenes/x.json', 'a cena “Praia”')).toBe('Um passo na cena “Praia” leva a outro apagado.');
    expect(friendlyMessage('Este passo nunca é alcançado.', 'scenes/x.json#b', place)).toBe('Este passo nunca é alcançado.');
  });
});
