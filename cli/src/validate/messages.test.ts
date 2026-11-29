import { describe, expect, it } from 'vitest';
import { KNOWN_CODES, SOURCE_LOCALE, VALIDATOR_CATALOGS, plainMessage } from './messages.js';

const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'it', 'de', 'ja', 'zh-Hans', 'zh-Hant'];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('mensagens do validador nos 9 idiomas (Req §9.1, M8-06)', () => {
  const source = VALIDATOR_CATALOGS[SOURCE_LOCALE]!.strings;

  it('são os 9 idiomas do produto', () => {
    expect(Object.keys(VALIDATOR_CATALOGS).sort()).toEqual([...LOCALES].sort());
    for (const l of LOCALES) expect(VALIDATOR_CATALOGS[l]!.locale).toBe(l);
  });

  it('nenhuma chave sem tradução, sem sobra e com os mesmos parâmetros do inglês', () => {
    for (const l of LOCALES) {
      const strings = VALIDATOR_CATALOGS[l]!.strings;
      expect(Object.keys(strings).sort(), l).toEqual(Object.keys(source).sort());
      for (const [key, value] of Object.entries(strings)) {
        expect(value.trim(), `${l} ${key}`).not.toBe('');
        expect(placeholders(value), `${l} ${key}`).toEqual(placeholders(source[key]!));
      }
    }
  });

  it('todo código com modelo de parâmetros também tem a frase geral', () => {
    for (const key of Object.keys(source).filter((k) => k.endsWith('/params'))) {
      expect(source[key.replace('/params', '')], key).toBeDefined();
    }
    expect(KNOWN_CODES.length).toBeGreaterThanOrEqual(90);
  });

  it('escolhe o idioma, aceita variantes e cai no inglês', () => {
    const args = ['R004', 'a.json#n1', 'x', { asset: 'bg/praia' }] as const;
    expect(plainMessage(...args, 'en')).toBe('The image or sound "bg/praia" used in a.json#n1 is no longer in the project.');
    expect(plainMessage(...args, 'de')).toContain('bg/praia');
    expect(plainMessage(...args, 'zh-TW')).toBe(plainMessage(...args, 'zh-Hant'));
    expect(plainMessage(...args, 'zh-CN')).toBe(plainMessage(...args, 'zh-Hans'));
    expect(plainMessage(...args, 'pt_PT')).toBe(plainMessage(...args, 'pt-BR'));
    expect(plainMessage(...args, 'ko')).toBe(plainMessage(...args, 'en'));
    expect(plainMessage('X999', 'onde', 'detalhe')).toBe('onde: detalhe');
  });
});
