/**
 * Mensagens em linguagem simples (Req §6): uma frase por código, com os parâmetros preenchidos.
 *
 * O texto técnico, igual ao do validador de referência, fica em `Diagnostic.detail` ("Detalhes" no Studio).
 * O Studio troca `onde` (arquivo#id) por títulos e nomes curtos ao mostrar a mensagem (M6-03).
 */

import de from './locales/de.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import ptBR from './locales/pt-BR.json' with { type: 'json' };
import zhHans from './locales/zh-Hans.json' with { type: 'json' };
import zhHant from './locales/zh-Hant.json' with { type: 'json' };

export type Params = Record<string, string | number>;

/**
 * Textos do validador nos 9 idiomas do produto (Req §9.1), em arquivos no formato de `locales/` (Data Model §9).
 * O inglês é a fonte; chave sem tradução cai no inglês. `validator/<código>` é a frase geral e
 * `validator/<código>/params` o modelo com os parâmetros preenchidos.
 */
export const VALIDATOR_CATALOGS: Record<string, { locale: string; strings: Record<string, string> }> = {
  en, 'pt-BR': ptBR, es, fr, it, de, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant,
};
export const SOURCE_LOCALE = 'en';
export const DEFAULT_LOCALE = 'pt-BR';

function catalogFor(locale: string): Record<string, string> {
  const exact = VALIDATOR_CATALOGS[locale];
  if (exact) return exact.strings;
  const l = locale.toLowerCase();
  const pick = l.startsWith('zh') ? (/hant|tw|hk|mo/.test(l) ? 'zh-Hant' : 'zh-Hans') : l.split(/[-_]/)[0]!;
  const byLang = pick === 'pt' ? 'pt-BR' : pick;
  return (VALIDATOR_CATALOGS[byLang] ?? VALIDATOR_CATALOGS[SOURCE_LOCALE]!).strings;
}

function text(locale: string, key: string): string | undefined {
  return catalogFor(locale)[key] ?? VALIDATOR_CATALOGS[SOURCE_LOCALE]!.strings[key];
}


function fill(t: string, p: Params): string | null {
  let missing = false;
  const s = t.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (p[k] === undefined) missing = true;
    return String(p[k] ?? '');
  });
  return missing ? null : s;
}

/** Frase simples para um diagnóstico, no idioma pedido (padrão `pt-BR`). */
export function plainMessage(code: string, where: string, detail: string, params: Params = {}, locale: string = DEFAULT_LOCALE): string {
  const p: Params = { onde: where, detalhe: detail, ...params };
  const specific = text(locale, `validator/${code}/params`);
  if (specific && Object.keys(params).length) {
    const s = fill(specific, p);
    if (s) return s;
  }
  const general = text(locale, `validator/${code}`);
  return (general ? fill(general, p) : null) ?? `${where}: ${detail}`;
}

export const KNOWN_CODES = Object.keys(en.strings)
  .filter((k) => !k.endsWith('/params'))
  .map((k) => k.slice('validator/'.length));
