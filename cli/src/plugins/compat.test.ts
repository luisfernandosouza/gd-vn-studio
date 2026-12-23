import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PINNED_GODOT } from '../vnplugin/godot.js';
import { compatibilityProblems, PLATFORM } from './compat.js';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const ok = { namespace: 'quiz', targets: ['runtime', 'editor'], sdk: { runtime: '^1.0.0', editor: '^1.0.0' }, compatibility: { runtime: '^1.0.0' } };

describe('compatibilidade de plugin', () => {
  it('as versões do produto conferem com os arquivos do repositório', () => {
    const host = readFileSync(resolve(REPO, 'runtime/vn_runtime/plugin_host/vn_plugin_host_impl.gd'), 'utf8');
    expect(host).toContain(`RUNTIME_VERSION := "${PLATFORM.runtime}"`);
    expect(host).toContain(`SDK_RUNTIME_VERSION := "${PLATFORM.sdkRuntime}"`);
    expect(JSON.parse(readFileSync(resolve(REPO, 'sdk/editor/package.json'), 'utf8')).version).toBe(PLATFORM.sdkEditor);
    expect(PINNED_GODOT).toContain(PLATFORM.godot);
  });

  it('aceita o que cabe e explica o que não cabe', () => {
    expect(compatibilityProblems(ok, '1.1.1')).toEqual([]);
    expect(compatibilityProblems({ ...ok, compatibility: { runtime: '^9.0.0', godot: '^3.0.0', studio: '^2.0.0' } }, '1.1.1')).toHaveLength(3);
    expect(compatibilityProblems({ ...ok, sdk: { runtime: 'abc' } })[0]).toMatch(/ilegível/);
    expect(compatibilityProblems({ ...ok, namespace: 'sys' })[0]).toMatch(/reservado/);
    expect(compatibilityProblems({ ...ok, namespace: '../../fora' })[0]).toMatch(/inválido/);
  });
});
