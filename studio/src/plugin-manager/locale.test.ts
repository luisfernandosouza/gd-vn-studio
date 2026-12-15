import { describe, expect, it } from 'vitest';
import { localizeParams, pluginText } from './locale';

const m = { default_locale: 'en', plugin_locales: { en: { 'a/x': 'Hello' }, pt: { 'a/y': 'Olá regional' }, 'pt-BR': { 'a/z': 'Oi' } } };

describe('pluginText (plugin_locales)', () => {
  it('segue idioma da interface, língua sem região, default_locale e por fim o texto do manifesto', () => {
    expect(pluginText(m, 'pt-BR', 'a/z', 'f')).toBe('Oi');
    expect(pluginText(m, 'pt-BR', 'a/y', 'f')).toBe('Olá regional');
    expect(pluginText(m, 'pt-BR', 'a/x', 'f')).toBe('Hello');
    expect(pluginText(m, 'pt-BR', 'a/none', 'fallback')).toBe('fallback');
  });
  it('traduz title e description de cada parâmetro e mantém o resto do schema', () => {
    const out = localizeParams({ ...m, plugin_locales: { 'pt-BR': { 'activity/g/param/d/title': 'Dificuldade' } } }, 'pt-BR', 'g', { type: 'object', properties: { d: { type: 'integer', title: 'Difficulty', minimum: 1 } } });
    expect(out?.properties?.d).toEqual({ type: 'integer', title: 'Dificuldade', minimum: 1 });
  });
});
