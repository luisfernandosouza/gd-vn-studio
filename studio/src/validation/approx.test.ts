import { describe, expect, it } from 'vitest';
import type { LogicalDocument } from '../document';
import { checkChapterScenes } from './approx';
import { codes, makeFont } from './font-fixtures';
import { checkFontCoverage, fontCheckKey, fontCoverage, requiredCharacters } from './fonts';


describe('cobertura de fonte (W020)', () => {
  it.each([4, 12] as const)('lê o cmap formato %i', (format) => {
    const covers = fontCoverage(makeFont(codes('aãあ'), format))!;
    expect(covers(0x61)).toBe(true);
    expect(covers(0xe3)).toBe(true);
    expect(covers(0x3042)).toBe(true);
    expect(covers(0x62)).toBe(false);
    expect(covers(0x65e5)).toBe(false);
  });

  it('arquivo que não é fonte não tem cobertura', () => {
    expect(fontCoverage(new Uint8Array(40))).toBeNull();
  });

  it('cada idioma pede os seus caracteres', () => {
    expect(requiredCharacters('pt-BR')).toContain(0xe7);
    expect(requiredCharacters('ja')).toContain(0x65e5);
    expect(requiredCharacters('zh-Hans')).not.toEqual(requiredCharacters('zh-Hant'));
    expect(requiredCharacters('ru')).toContain(0x44f);
  });
});

const latin = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'].concat([...'áàâãçéêíóôõúüÁÃÇÉÓÚ']);
const fontFiles: Record<string, Uint8Array> = {
  '/p/assets/fonts/latim.ttf': makeFont(codes(latin.join('')), 12),
  '/p/assets/fonts/cjk.ttf': makeFont([...requiredCharacters('ja'), ...requiredCharacters('ko')], 4),
};
const read = async (path: string): Promise<Uint8Array> => {
  const f = fontFiles[path];
  if (!f) throw new Error('ausente');
  return f;
};

function themeDoc(fonts: Record<string, unknown>, locales: string[]): LogicalDocument {
  return {
    project: { locales },
    assets: { latim: { path: 'fonts/latim.ttf', type: 'font' }, cjk: { path: 'fonts/cjk.ttf', type: 'font' } },
    theme: { fonts },
    chapters: {},
    scenes: {},
  } as unknown as LogicalDocument;
}

describe('W020 com os arquivos de fonte', () => {
  it('avisa idioma que a fonte do tema não cobre e não tem reserva', async () => {
    const out = await checkFontCoverage(themeDoc({ dialogue: 'latim', fallbacks: {} }, ['pt-BR', 'ja']), '/p', read);
    expect(out.map((p) => [p.code, p.message.includes('ja')])).toEqual([['W020', true]]);
    expect(out[0]!.target).toEqual({ kind: 'theme' });
  });

  it('a reserva do idioma que cobre resolve; a que não cobre, não', async () => {
    expect(await checkFontCoverage(themeDoc({ dialogue: 'latim', fallbacks: { ja: ['cjk'] } }, ['pt-BR', 'ja']), '/p', read)).toEqual([]);
    const out = await checkFontCoverage(themeDoc({ dialogue: 'latim', fallbacks: { ja: 'latim' } }, ['ja']), '/p', read);
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toContain('também não tem');
  });

  it('sem fonts.fallbacks a reserva é a Noto do preset, e sem fonte própria não há o que conferir', async () => {
    expect(await checkFontCoverage(themeDoc({ dialogue: 'latim' }, ['ja']), '/p', read)).toEqual([]);
    expect(await checkFontCoverage(themeDoc({ fallbacks: {} }, ['ja']), '/p', read)).toEqual([]);
  });

  it('fonte ilegível não gera aviso, e a chave muda com o tema', async () => {
    const doc = themeDoc({ dialogue: 'latim', fallbacks: {} }, ['ja']);
    expect(await checkFontCoverage(doc, '/p', async () => { throw new Error('x'); })).toEqual([]);
    expect(fontCheckKey(doc)).not.toBe(fontCheckKey(themeDoc({ dialogue: 'cjk', fallbacks: {} }, ['ja'])));
  });
});

function chaptersDoc(chapter: Record<string, unknown>, scenes: Record<string, unknown>): LogicalDocument {
  return { chapters: { c1: { id: 'c1', title: 'Praia', ...chapter } }, scenes } as unknown as LogicalDocument;
}
const cond = [{ variable: 'global.x', operator: 'equals', value: 1 }];

describe('W005 aproximado', () => {
  const completion = { conditions: cond };

  it('avisa quando o capítulo só termina por condições e não tem nenhuma cena agendada', () => {
    const out = checkChapterScenes(chaptersDoc({ completion }, { s1: { chapter: 'c1', scheduling: { mode: 'manual' } } }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ code: 'W005', severity: 'warning', target: { kind: 'chapter', chapterId: 'c1' } });
    expect(out[0]!.message).toContain('“Praia”');
  });

  it('avisa quando todas as cenas agendadas dependem de condições', () => {
    const scenes = { s1: { chapter: 'c1', scheduling: { conditions: cond } }, s2: { chapter: 'c1', scheduling: { conditions: cond } } };
    expect(checkChapterScenes(chaptersDoc({ completion }, scenes))).toHaveLength(1);
  });

  it('não avisa com uma cena sem condições, com fallback_scene, sem completion.conditions ou com cena global livre', () => {
    const gated = { s1: { chapter: 'c1', scheduling: { conditions: cond } } };
    expect(checkChapterScenes(chaptersDoc({ completion }, { ...gated, free: { chapter: 'c1', scheduling: {} } }))).toEqual([]);
    expect(checkChapterScenes(chaptersDoc({ completion: { ...completion, fallback_scene: 's1' } }, gated))).toEqual([]);
    expect(checkChapterScenes(chaptersDoc({}, gated))).toEqual([]);
    expect(checkChapterScenes(chaptersDoc({ completion }, { ...gated, g: { chapter: null } }))).toEqual([]);
  });

  it('cena de outro capítulo não conta', () => {
    expect(checkChapterScenes(chaptersDoc({ completion }, { other: { chapter: 'c2' } }))).toHaveLength(1);
  });
});
