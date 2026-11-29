/**
 * Caminhos sem Node: o mesmo que `node:path` (variante posix) para o que o validador usa, para o código
 * rodar também na WebView do Studio. Aceita `\` na entrada e devolve sempre `/` (o Node aceita `/` no Windows).
 */
const norm = (p: string): string => p.replace(/\\/g, '/');
const isAbs = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

/** Resolve `.` e `..` e tira barras repetidas. Mantém a raiz (`/` ou `C:/`) no início. */
function normalize(p: string): string {
  const abs = isAbs(p);
  const drive = /^[A-Za-z]:\//.exec(p)?.[0] ?? (p.startsWith('/') ? '/' : '');
  const parts: string[] = [];
  for (const seg of p.slice(drive.length).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!abs) parts.push('..');
    } else parts.push(seg);
  }
  const body = parts.join('/');
  return abs ? drive + body : body || '.';
}

function join(...parts: string[]): string {
  const joined = parts.filter((p) => p !== '').map(norm).join('/');
  return joined === '' ? '.' : normalize(joined);
}

function resolve(...parts: string[]): string {
  let out = '';
  for (let i = parts.length - 1; i >= 0 && !isAbs(out); i--) {
    const p = norm(parts[i]!);
    if (p !== '') out = out ? `${p}/${out}` : p;
  }
  if (!isAbs(out)) {
    const cwd = (globalThis as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '/';
    out = out ? `${norm(cwd)}/${out}` : norm(cwd);
  }
  const n = normalize(out);
  return n.length > 1 && n.endsWith('/') && !/^[A-Za-z]:\/$/.test(n) ? n.slice(0, -1) : n;
}

function dirname(p: string): string {
  const n = norm(p).replace(/\/+$/, '');
  const i = n.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  return n.slice(0, i);
}

function basename(p: string): string {
  const n = norm(p).replace(/\/+$/, '');
  return n.slice(n.lastIndexOf('/') + 1);
}

function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

export default { sep: '/', join, resolve, dirname, basename, relative };
