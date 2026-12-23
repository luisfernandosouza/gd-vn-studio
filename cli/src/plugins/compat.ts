/**
 * Compatibilidade e conflitos de plugins (Plugin SDK §11.1 e §3), com a mesma regra no Plugin Manager, no
 * Dependency Resolver e no validador. Sem dependências do Node, para o Studio poder importar.
 */
import { parseVer, satisfies } from '../validate/semver.js';

/** Versões deste produto contra as quais as faixas do manifesto são conferidas. */
export const PLATFORM = {
  runtime: '1.0.0',
  sdkRuntime: '1.0.0',
  sdkEditor: '1.0.1',
  godot: '4.7.2',
} as const;

/** Namespaces reservados (Data Model §3; Plugin SDK §3). */
export const RESERVED_NAMESPACES = ['sys', 'story', 'vn', 'global', 'character', 'chapter', 'scene', 'plugin'];

/** O que a conferência lê do `plugin.json`. */
export interface CompatManifest {
  id?: unknown;
  namespace?: unknown;
  targets?: unknown;
  sdk?: { runtime?: unknown; editor?: unknown };
  compatibility?: { runtime?: unknown; godot?: unknown; studio?: unknown };
}

const readable = (range: string): boolean =>
  range
    .split('||')
    .every((alt) => alt.split(/\s+/).filter(Boolean).every((c) => parseVer(c.replace(/^(\^|~|>=|<=|>|<|=)/, '')) !== null));

/**
 * Problemas do plugin com esta versão do produto, em frases. `studio` é a versão do Studio; sem ela
 * (build), as faixas do editor não são conferidas.
 */
export function compatibilityProblems(m: CompatManifest, studio?: string): string[] {
  const out: string[] = [];
  const ns = String(m.namespace ?? '');
  if (RESERVED_NAMESPACES.includes(ns)) out.push(`usa o namespace reservado "${ns}"`);
  else if (!/^[a-z_][a-z0-9_]*$/.test(ns)) out.push(`tem um namespace inválido: "${ns}"`);
  const targets = Array.isArray(m.targets) ? m.targets : [];
  const checks: [string, unknown, string, boolean][] = [];
  if (targets.includes('runtime')) {
    checks.push(['compatibility.runtime', m.compatibility?.runtime, PLATFORM.runtime, true]);
    checks.push(['sdk.runtime', m.sdk?.runtime, PLATFORM.sdkRuntime, true]);
    checks.push(['compatibility.godot', m.compatibility?.godot, PLATFORM.godot, false]);
  }
  if (studio !== undefined && targets.includes('editor')) {
    checks.push(['sdk.editor', m.sdk?.editor, PLATFORM.sdkEditor, false]);
    checks.push(['compatibility.studio', m.compatibility?.studio, studio, false]);
  }
  for (const [field, range, version, required] of checks) {
    if (range === undefined || range === '') {
      if (required) out.push(`não declara ${field}`);
    } else if (typeof range !== 'string' || !readable(range)) out.push(`tem ${field} ilegível: "${String(range)}"`);
    else if (!satisfies(version, range)) out.push(`pede ${field} "${range}", e a versão daqui é ${version}`);
  }
  return out;
}
