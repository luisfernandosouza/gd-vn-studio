import { describe, expect, it } from 'vitest';
import type { LogicalDocument } from '../document';
import expected from './fixtures/runtime-rects.json';
import source from './fixtures/runtime-screens.json';
import { layoutScreen, positionFor, type Frame, type Rect } from './layout';
import { tableMeasure, type Measure } from './measure';
import type { Json } from './model';

/**
 * O editor põe cada item onde o jogo põe: as telas da demo e uma tela com todas as regras de organização, medidas no
 * Godot (`scripts/runtime-rects.gd`), têm os mesmos retângulos aqui, com no máximo 2 px de diferença.
 */
const doc = {
  project: { default_locale: 'pt-BR', settings: { resolution: [1920, 1080] } },
  theme: source.theme,
  assets: {},
  locales: { en: {}, ja: {} },
  ui: source.screens,
  sets: {},
} as unknown as LogicalDocument;

const rects = expected.rects as unknown as Record<string, Record<string, [number, number, number, number]>>;
const images = expected.images as unknown as Record<string, [number, number]>;
const text = expected.text as Record<string, number>;
const lines = expected.lines as Record<string, number>;
const missing: string[] = [];
const measure: Measure = {
  image: (id) => images[id] ?? null,
  textWidth: (t, f) => {
    if (t === '') return 0;
    const w = text[`${f.asset}|${f.size}|${t}`];
    if (w === undefined) missing.push(`${f.asset}|${f.size}|${t}`);
    return w ?? 0;
  },
  lineHeight: (f) => lines[`${f.asset}|${f.size}`] ?? 0,
};
const RUNTIME_PT: Record<string, string> = { windowed: 'Janela', fullscreen: 'Tela cheia', borderless: 'Sem bordas' };
const runtimeText = (key: string, fallback: string): string => RUNTIME_PT[key.split('/').pop()!] ?? fallback;

const frames = (source.frames as [number, number][]).map(([width, height]): Frame => ({ width, height, base: [1920, 1080], origin: [(width - 1920) / 2, (height - 1080) / 2] }));

describe('o canvas e o jogo põem os itens no mesmo lugar', () => {
  for (const frame of frames) {
    for (const [id, screen] of Object.entries(source.screens as unknown as Record<string, Json>)) {
      it(`${id} em ${frame.width}×${frame.height}`, () => {
        const got = layoutScreen(doc, screen, frame, { measure, runtimeText });
        const want = rects[`${id}@${frame.width}x${frame.height}`]!;
        expect([...got.keys()].sort()).toEqual(Object.keys(want).sort());
        const far: string[] = [];
        for (const [el, w] of Object.entries(want)) {
          const g = got.get(el)!;
          const diff = [g.x - w[0], g.y - w[1], g.w - w[2], g.h - w[3]];
          if (diff.some((d) => Math.abs(d) > 2)) far.push(`${el}: editor ${[g.x, g.y, g.w, g.h].map((v) => v.toFixed(1)).join(' ')}, jogo ${w.join(' ')}`);
        }
        expect(far).toEqual([]);
        expect(missing).toEqual([]);
      });
    }
  }

  it('a posição gravada devolve o item ao mesmo ponto, inclusive colado na borda', () => {
    for (const frame of frames) {
      for (const screen of Object.values(source.screens as unknown as Record<string, Json>)) {
        for (const e of screen.elements as Json[]) {
          if (e.type === 'hotspot') continue;
          const rect = layoutScreen(doc, screen, frame, { measure, runtimeText }).get(String(e.id)) as Rect;
          const pos = (e.position as number[] | undefined) ?? [0.5, 0.5];
          const back = positionFor(e, rect, frame);
          expect(back[0]).toBeCloseTo(pos[0]!, 4);
          expect(back[1]).toBeCloseTo(pos[1]!, 4);
        }
      }
    }
  });

  it('sem a fonte do projeto, a tabela da fonte do preset serve de medida', () => {
    // medidas do Godot com a Noto Sans Regular
    for (const [t, size, w] of [['Novo jogo', 30, 144], ['Configurações', 30, 203], ['Modo stream (versão censurada)', 28, 431], ['Sair', 48, 84]] as const) {
      expect(Math.abs(tableMeasure.textWidth(t, { asset: 'preset/font_body', size }) - w)).toBeLessThanOrEqual(3);
    }
    expect(tableMeasure.lineHeight({ asset: 'preset/font_body', size: 30 })).toBe(42);
  });
});
