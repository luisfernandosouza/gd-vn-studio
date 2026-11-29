import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Revisão M8-06 (Req §9.1): nenhuma chave do produto sem tradução nos 9 idiomas. */
const ROOT = new URL('../../', import.meta.url).pathname;
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'it', 'de', 'ja', 'zh-Hans', 'zh-Hant'];
const placeholders = (s: string) => [...s.matchAll(/\{(\w[\w.]*)\}/g)].map((m) => m[1]).sort();

const preset = (l: string) =>
  (JSON.parse(readFileSync(join(ROOT, 'docs/specs/presets/classic/locales', `${l}.json`), 'utf8')) as {
    locale: string;
    strings: Record<string, string>;
  });

function gdFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? gdFiles(p) : p.endsWith('.gd') ? [p] : [];
  });
}

describe('textos prontos do runtime (preset classic) nos 9 idiomas', () => {
  const source = preset('en').strings;

  it('todos os idiomas têm as mesmas chaves, sem texto vazio e com os mesmos parâmetros', () => {
    for (const l of LOCALES) {
      const file = preset(l);
      expect(file.locale).toBe(l);
      expect(Object.keys(file.strings).sort(), l).toEqual(Object.keys(source).sort());
      for (const [k, v] of Object.entries(file.strings)) {
        expect(v.trim(), `${l} ${k}`).not.toBe('');
        expect(placeholders(v), `${l} ${k}`).toEqual(placeholders(source[k]!));
      }
    }
  });

  it('toda chave runtime/ que o código do runtime consulta existe no preset', () => {
    const used = new Set<string>();
    for (const f of gdFiles(join(ROOT, 'runtime/vn_runtime'))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/"(runtime\/[\w/.-]+)"/g)) {
        if (!m[1]!.endsWith('/')) used.add(m[1]!);
      }
    }
    expect([...used].filter((k) => !(k in source)).sort()).toEqual([]);
  });
});
