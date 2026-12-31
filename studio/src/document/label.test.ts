import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOGS, UI_LOCALES, translate } from '../i18n/translate';
import { fieldLab, lab, resolveLabel } from './label';

const SRC = join(__dirname, '..');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

describe('rótulos de desfazer/refazer (#288)', () => {
  const used = new Set<string>();
  for (const f of walk(SRC)) for (const m of readFileSync(f, 'utf8').matchAll(/\blab\(\s*(?:'([a-z0-9_]+)'|`([a-z0-9_]*)\$\{)/g)) if (m[1]) used.add(m[1]);

  it('todo rótulo de Command usado no código existe nos 9 idiomas', () => {
    expect(used.size).toBeGreaterThan(40);
    for (const { code } of UI_LOCALES) for (const name of used) expect(CATALOGS[code].strings[`studio/hist/${name}`], `${code} ${name}`).toBeDefined();
  });

  it('Editar {campo} usa o nome do formulário, nunca o do arquivo (#402)', () => {
    const pt = (path: string) => resolveLabel((key, params) => translate('pt-BR', key, params), fieldLab(path, 'edit_node'));
    expect(pt('/text')).toBe('Editar Texto');
    expect(pt('/start')).toBe('Editar Passo inicial');
    expect(pt('/options/@o1/censored_label')).toBe('Editar Rótulo censurado');
    expect(pt('/transition/duration')).toBe('Editar Duração da transição (s)');
    expect(pt('/algo_interno')).toBe('Editar passo');
  });

  it('traduz com parâmetros e parâmetros aninhados, no idioma pedido', () => {
    const at = (locale: 'en' | 'pt-BR' | 'ja') => (key: string, params?: Record<string, string | number>) => translate(locale, key, params);
    const label = lab('gallery_section_on', { section: lab('gallery_section_music') });
    expect(resolveLabel(at('pt-BR'), label)).toBe('Ligar a seção Músicas da galeria');
    expect(resolveLabel(at('en'), label)).toBe('Turn on the Music section of the gallery');
    expect(resolveLabel(at('ja'), lab('edit'))).toBe('編集');
    expect(resolveLabel(at('en'), 'texto de plugin')).toBe('texto de plugin');
  });
});
