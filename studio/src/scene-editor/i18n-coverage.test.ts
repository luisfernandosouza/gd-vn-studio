import { describe, expect, it } from 'vitest';
import { CATALOGS, SOURCE_LOCALE, UI_LOCALES } from '../i18n/translate';
import { nodeHandles } from './graph';
import { NODE_SPECS } from './inspector-spec';
import { NODE_TYPES, summarizeNode, type SceneNode } from './nodes';

const tr = (key: string, params?: Record<string, string | number>): string => `«${key}${params ? JSON.stringify(params) : ''}»`;

/** F3.3: o editor de cenas nunca mostra valor cru (enum, alça do grafo, "Depois"); tudo tem texto traduzido nos 9 idiomas. */
describe('cobertura de tradução do editor de cenas (F3.3)', () => {
  const enums = Object.values(NODE_SPECS).flatMap((spec) =>
    [...spec.fields, ...(spec.list?.fields ?? []), ...(spec.after ?? [])].filter((f) => f.kind === 'enum').flatMap((f) => (f.options ?? []).map((o) => `studio/scene/enum/${f.path.split('/').pop()}/${o}`)),
  );
  const handleKeys = ['next', 'goto', 'else', 'on_fail', 'on_error', 'exit', 'case'].map((h) => `studio/scene/handle/${h}`);
  const thenKeys = ['schedule', 'scene', 'end_chapter', 'end_game'].map((k) => `studio/scene/summary/then_${k}`);

  it('todo valor de enum do inspetor tem texto em cada idioma', () => {
    expect(enums.length).toBeGreaterThan(10);
    for (const { code } of UI_LOCALES) for (const key of [...enums, ...handleKeys, ...thenKeys]) expect(CATALOGS[code].strings[key], `${code} ${key}`).toBeTruthy();
    expect(CATALOGS[SOURCE_LOCALE].strings['studio/scene/enum/kind/slide_left']).toBeTruthy();
  });

  it('as alças do grafo saem traduzidas', () => {
    const nodes: SceneNode[] = [
      { id: 'b', type: 'branch', cases: [{ id: 'c1', conditions: [], goto: 'b' }] },
      { id: 'i', type: 'interact', hotspots: [] },
      { id: 'e', type: 'effects', effects: [] },
      { id: 'p', type: 'plugin', activity: 'x' },
      { id: 'j', type: 'jump', goto: 'b' },
    ];
    const labels = nodes.flatMap((n) => nodeHandles(n, tr).map((h) => h.label));
    expect(labels).toEqual(expect.arrayContaining([tr('studio/scene/handle/else'), tr('studio/scene/handle/exit'), tr('studio/scene/handle/on_fail'), tr('studio/scene/handle/on_error'), tr('studio/scene/handle/goto'), tr('studio/scene/handle/case', { n: 1 })]));
    expect(labels).not.toContain('else');
    expect(labels).not.toContain('on_fail');
  });

  it('o "Depois" do Fim da cena vira frase', () => {
    const sceneTitle = (id: string): string => (id === 's2' ? 'Pescaria' : id);
    const sum = (then: unknown): string => summarizeNode({ id: 'x', type: 'end', then } as SceneNode, (id) => id, { t: tr, sceneTitle });
    expect(sum({ scene: 's2' })).toBe(tr('studio/scene/summary/then_scene', { scene: 'Pescaria' }));
    expect(sum('end_game')).toBe(tr('studio/scene/summary/then_end_game'));
    expect(sum(undefined)).toBe(tr('studio/scene/summary/then_schedule'));
  });

  it('Escolha, Desvio, Efeitos e Salto têm resumo (F3.6)', () => {
    const sum = (n: Record<string, unknown>): string => summarizeNode({ id: 'x', ...n } as SceneNode, (id) => id, { t: tr, sceneTitle: (id) => id, stepName: (id) => `«${id}»` });
    expect(sum({ type: 'choice', prompt: 'E agora?', options: [{ id: 'o', text: 'a' }] })).toBe(`E agora? · ${tr('studio/scene/summary/options', { count: 1 })}`);
    expect(sum({ type: 'branch', cases: [] })).toBe(tr('studio/scene/summary/cases', { count: 0 }));
    expect(sum({ type: 'effects', effects: [{}, {}] })).toBe(tr('studio/scene/summary/effects', { count: 2 }));
    expect(sum({ type: 'jump', goto: 'n3' })).toBe(tr('studio/scene/summary/jump', { target: '«n3»' }));
    expect(sum({ type: 'hide', character: '*' })).toBe(tr('studio/scene/summary/all_characters'));
    expect(sum({ type: 'interact', hotspots: [] })).toBe(tr('studio/scene/summary/hotspots', { count: 0 }));
  });

  it('o resumo de áudio traduz ação e canal', () => {
    const s = summarizeNode({ id: 'a', type: 'audio', action: 'play', channel: 'music' } as SceneNode, (id) => id, { t: tr, sceneTitle: (id) => id });
    expect(s).toContain('studio/scene/enum/action/play');
    expect(s).toContain('studio/scene/enum/channel/music');
    expect(NODE_TYPES.length).toBeGreaterThan(0);
  });
});
