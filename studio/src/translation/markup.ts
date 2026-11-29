/**
 * Conferência da marcação de texto (Data Model §9.1), igual à do validador (R018): marcas conhecidas,
 * parâmetros válidos e pares equilibrados. Devolve a primeira mensagem de erro ou `null`.
 */
const MARKUP = /\[\[|\]\]|\[(\/?)([a-z]+)(=[^\]]*)?\]/g;
const PAIRED = new Set(['b', 'i', 'color', 'speed']);

function paramOk(tag: string, p: string | null): boolean {
  if (tag === 'b' || tag === 'i') return p === null;
  if (tag === 'color') return p !== null && /^#[0-9a-fA-F]{6}$/.test(p);
  if (p === null || !/^\s*[+-]?(\d+\.?\d*|\.\d+)\s*$/.test(p)) return false;
  const v = Number(p);
  return tag === 'pause' ? v >= 0 && v <= 10 : v >= 0.1 && v <= 10;
}

export function markupError(text: string): string | null {
  const stack: string[] = [];
  for (const m of text.matchAll(MARKUP)) {
    if (m[0] === '[[' || m[0] === ']]') continue;
    const close = m[1]!;
    const tag = m[2]!;
    if (!PAIRED.has(tag) && tag !== 'pause') return `marcação desconhecida [${close}${tag}]`;
    const param = m[3] ? m[3].slice(1) : null;
    if (!close && !paramOk(tag, param)) return `parâmetro inválido em [${tag}${param !== null ? `=${param}` : ''}]`;
    if (tag === 'pause') continue;
    if (!close) stack.push(tag);
    else if (stack.pop() !== tag) return `[/${tag}] sem abertura correspondente`;
  }
  const open = stack.pop();
  return open ? `[${open}] sem fechamento` : null;
}
