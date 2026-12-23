import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateProject } from './index.js';

const examples = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..', 'docs/specs/examples');
const FISHING = join(examples, 'fishing-plugin');
const ID = 'vnstudio.fishing';

/** Cópia do demo com o plugin de pesca desativado; `edit` mexe em outros arquivos. */
function disabled(edit: (read: (f: string) => any, write: (f: string, v: unknown) => void) => void = () => {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'p024-'));
  cpSync(join(examples, 'demo-project'), dir, { recursive: true });
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const write = (f: string, v: unknown) => writeFileSync(join(dir, f), JSON.stringify(v));
  const plugins = read('plugins.json');
  plugins.plugins[ID].enabled = false;
  write('plugins.json', plugins);
  edit(read, write);
  return dir;
}

describe('plugin desativado (P024)', () => {
  // o build não prepara o plugin desativado, então o validador não recebe o manifesto
  it.each([
    ['com', [FISHING]],
    ['sem', []],
  ])('%s o manifesto, acusa P024 no passo e no elemento, sem "não existe"', (_name, dirs) => {
    const { errors } = validateProject(disabled(), dirs as string[], { export: true });
    expect(errors.filter((e) => ['P002', 'P020', 'R005', 'U001'].includes(e.code))).toEqual([]);
    const where = errors.filter((e) => e.code === 'P024').map((e) => e.where);
    expect(where.some((w) => /^scenes\/.+\.json#[0-9a-f-]+$/.test(w))).toBe(true);
    expect(where.some((w) => /^ui\/extras\.json#.+$/.test(w))).toBe(true);
  });

  it('acusa variável derivada do projeto que lê o plugin', () => {
    const dir = disabled((read, write) => {
      const vars = read('variables.json');
      vars.global.push({ key: 'peixes', type: 'integer', derived: { var: 'plugin.fishing.total_caught' } });
      write('variables.json', vars);
    });
    const { errors } = validateProject(dir, [], { export: true });
    expect(errors.filter((e) => e.code === 'P024').map((e) => e.where)).toContain('variables/global.peixes');
    expect(errors.filter((e) => e.code === 'R005')).toEqual([]);
  });
});
