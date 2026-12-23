/**
 * SemVer com faixas no formato do npm, a mesma regra do jogo (`runtime/vn_runtime/plugin_host/
 * vn_plugin_semver.gd`) e de `docs/specs/tools/validate.py`. As três são conferidas contra
 * `docs/specs/conformance/semver/cases.json`.
 */

/** [major, minor, patch, prerelease] */
type Ver = [number, number, number, string];
type Partial = [number | null, number | null, number | null, string];
type Comparator = [string, Ver];

const NUMBER = /^\d+$/;

export function parseVer(version: string): Ver | null {
  let v = version.trim();
  if (v.startsWith('v') || v.startsWith('=')) v = v.slice(1);
  v = v.split('+')[0]!;
  const cut = v.indexOf('-');
  const pre = cut >= 0 ? v.slice(cut + 1) : '';
  const parts = (cut >= 0 ? v.slice(0, cut) : v).split('.');
  if (parts.length !== 3 || !parts.every((p) => NUMBER.test(p))) return null;
  return [Number(parts[0]), Number(parts[1]), Number(parts[2]), pre];
}

function comparePre(a: string, b: string): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const x = a.split('.');
  const y = b.split('.');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!;
    const q = y[i]!;
    if (p === q) continue;
    const np = NUMBER.test(p);
    const nq = NUMBER.test(q);
    if (np && nq) return Number(p) < Number(q) ? -1 : 1;
    if (np !== nq) return np ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return Math.sign(x.length - y.length);
}

function compare(a: Ver, b: Ver): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number) ? -1 : 1;
  }
  return comparePre(a[3], b[3]);
}

function partial(token: string): Partial | null {
  if (!token) return null;
  let t = token.split('+')[0]!;
  const cut = t.indexOf('-');
  const pre = cut >= 0 ? t.slice(cut + 1) : '';
  if (cut >= 0) t = t.slice(0, cut);
  if (t.startsWith('v')) t = t.slice(1);
  const parts = t.split('.');
  if (parts.length > 3) return null;
  const out: Partial = [null, null, null, pre];
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]!;
    if (s === 'x' || s === 'X' || s === '*') break;
    if (!NUMBER.test(s)) return null;
    out[i as 0 | 1 | 2] = Number(s);
  }
  return out;
}

const fill = (p: Partial): Ver => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3]];
/** A menor versão acima da faixa parcial (1.2 → 1.3.0, 1 → 2.0.0). */
const bump = (p: Partial): Ver => (p[1] === null ? [p[0]! + 1, 0, 0, ''] : [p[0]!, p[1] + 1, 0, '']);

/** Lista de comparadores; `null` se a faixa não é legível. */
function comparators(expr: string): Comparator[] | null {
  const out: Comparator[] = [];
  if (expr === '' || expr === '*' || expr === 'x' || expr === 'X') return out;
  const hy = expr.indexOf(' - ');
  if (hy >= 0) {
    const lo = partial(expr.slice(0, hy).trim());
    const hi = partial(expr.slice(hy + 3).trim());
    if (!lo || !hi) return null;
    out.push(['>=', fill(lo)]);
    if (hi[0] !== null) out.push(hi[2] !== null ? ['<=', fill(hi)] : ['<', bump(hi)]);
    return out;
  }
  // `>= 1.0.0` é o mesmo que `>=1.0.0`
  const tokens = expr.replace(/(>=|<=|>|<|=|\^|~) +/g, '$1').split(' ').filter(Boolean);
  for (const raw of tokens) {
    const op = /^(>=|<=|>|<|=|\^|~)?/.exec(raw)![0];
    const p = partial(raw.slice(op.length));
    if (!p) return null;
    const [major, minor, patch] = p;
    if (op === '^') {
      out.push(['>=', fill(p)]);
      if (major === null) continue;
      if (major > 0 || minor === null) out.push(['<', [major + 1, 0, 0, '']]);
      else if (minor > 0 || patch === null) out.push(['<', [0, minor + 1, 0, '']]);
      else out.push(['<', [0, 0, patch + 1, '']]);
    } else if (op === '~') {
      out.push(['>=', fill(p)]);
      if (major === null) continue;
      out.push(['<', minor === null ? [major + 1, 0, 0, ''] : [major, minor + 1, 0, '']]);
    } else if (op === '>' || op === '<=' || op === '>=' || op === '<') {
      if (op === '>' && patch === null && major !== null) out.push(['>=', bump(p)]);
      else if (op === '<=' && patch === null && major !== null) out.push(['<', bump(p)]);
      else out.push([op, fill(p)]);
    } else {
      if (major === null) continue;
      if (patch !== null) out.push(['=', fill(p)]);
      else out.push(['>=', fill(p)], ['<', bump(p)]);
    }
  }
  return out;
}

const test = (c: number, op: string): boolean => (op === '>=' ? c >= 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : op === '<' ? c < 0 : c === 0);

export function isValidRange(range: string): boolean {
  return range.split('||').every((alt) => comparators(alt.trim()) !== null);
}

/** Pré-lançamento só casa com faixa que cita o mesmo `major.minor.patch`. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVer(version);
  if (!v) return false;
  return range.split('||').some((alt) => {
    const list = comparators(alt.trim());
    if (!list || !list.every(([op, c]) => test(compare(v, c), op))) return false;
    return !v[3] || list.some(([, c]) => !!c[3] && c[0] === v[0] && c[1] === v[1] && c[2] === v[2]);
  });
}
