import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findHardcodedText } from './hardcoded';

const SRC = join(__dirname, '..');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsxFiles(p);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [p] : [];
  });
}

/**
 * Telas que ainda têm texto fixo em português e não passam por `t()` (issue #233). A lista só pode encolher:
 * uma tela nova, ou uma tela migrada, que volte a ter texto fixo faz o teste falhar.
 */
const PENDING = new Set<string>([
  'assets/AssetManager.tsx',
  'characters/CharacterManager.tsx',
  'export/BuildReport.tsx',
  'export/ExportWizard.tsx',
  'menu-editor/ActionBuilder.tsx',
  'menu-editor/MenuEditor.tsx',
  'menu-editor/SetEditor.tsx',
  'menu-editor/StyleLibrary.tsx',
  'plugin-manager/PluginManager.tsx',
  'settings/ProjectSettings.tsx',
]);

describe('cobertura de tradução das telas (Req §9.1)', () => {
  const files = tsxFiles(SRC).map((p) => relative(SRC, p).replace(/\\/g, '/'));

  it('toda tela fora da lista de pendentes usa t() em vez de texto fixo', () => {
    const offenders = files
      .filter((f) => !PENDING.has(f))
      .map((f) => ({ f, found: findHardcodedText(readFileSync(join(SRC, f), 'utf8')) }))
      .filter((x) => x.found.length > 0)
      .map((x) => `${x.f}: ${x.found.slice(0, 3).map((h) => `${h.line} "${h.text}"`).join('; ')}`);
    expect(offenders, 'texto fixo em tela; mova para i18n/locales/*.json e use t()').toEqual([]);
  });

  it('a lista de pendentes só tem telas que ainda têm texto fixo', () => {
    const stale = [...PENDING].filter((f) => !files.includes(f) || findHardcodedText(readFileSync(join(SRC, f), 'utf8')).length === 0);
    expect(stale, 'tela migrada: tire da lista PENDING').toEqual([]);
  });
});
