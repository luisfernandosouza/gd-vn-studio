/**
 * Detecta texto fixo em JSX (Req §9.1): texto entre tags ou valor literal de `label`, `title`, `hint`,
 * `placeholder`, `description`, `aria-label` e `alt` que não passa por `t()`. Usado só pelo teste de cobertura
 * (`i18n/coverage.test.ts`); é uma heurística, não um parser completo.
 */
const ATTRS = ['label', 'title', 'hint', 'placeholder', 'description', 'aria-label', 'alt', 'aria-description'];
const ATTR_RE = new RegExp(`\\b(${ATTRS.join('|')})="([^"]*)"`, 'g');
// Texto entre `>` e `<` numa mesma linha, sem chaves; `>` de seta (=>) e genéricos ficam de fora.
const TEXT_RE = /<[A-Za-z][^<>]*>([^<>{}=]*[A-Za-zÀ-ÿ]{2,}[^<>{}=]*)<\//g;
/** Nomes próprios que não se traduzem. */
const BRAND = new Set(['Visual Novel Studio', 'Windows', 'macOS', 'Godot']);

const looksLikeWords = (s: string): boolean => /[A-Za-zÀ-ÿ]{3,}/.test(s.replace(/&[a-z]+;/g, ''));

export interface Finding {
  line: number;
  text: string;
}

export function findHardcodedText(source: string): Finding[] {
  const out: Finding[] = [];
  const lines = source.split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trim();
    // Texto de JSX em linha própria, logo depois de uma tag que abre na linha de cima (`<button ...>`).
    const prev = (lines[i - 1] ?? '').trim();
    if (/^[A-Za-zÀ-ÿ¿¡“"(][^<>{}=;`]*$/.test(line) && prev.endsWith('>') && !prev.endsWith('=>') && prev.includes('<') && looksLikeWords(line) && !/[(),]\s*$/.test(line)) {
      out.push({ line: i + 1, text: line });
    }
    if (line.startsWith('//') || line.startsWith('*') || line.startsWith('import ')) return;
    // `placeholder="happy"`: exemplo de valor (uma palavra só), não frase para traduzir.
    for (const m of line.matchAll(ATTR_RE)) if (looksLikeWords(m[2]!) && !(m[1] === 'placeholder' && !/\s/.test(m[2]!.trim()))) out.push({ line: i + 1, text: m[2]!.trim() });
    for (const m of line.matchAll(TEXT_RE)) {
      const text = m[1]!.trim();
      if (text && looksLikeWords(text) && !BRAND.has(text) && !/^[A-Za-z_.]+$/.test(text)) out.push({ line: i + 1, text });
    }
  });
  return out;
}
