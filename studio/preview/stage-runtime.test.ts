import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sem tipos
import { stagePreviewRuntime } from '../scripts/stage-preview-runtime.mjs';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function rig(webFiles: string[] = ['index.html', 'index.js', 'index.wasm', 'index.pck']) {
  const dir = mkdtempSync(join(tmpdir(), 'stage-'));
  dirs.push(dir);
  const web = join(dir, 'web');
  mkdirSync(web);
  for (const f of webFiles) {
    mkdirSync(join(web, f, '..'), { recursive: true });
    writeFileSync(join(web, f), f);
  }
  writeFileSync(join(dir, 'runtime-preview.pck'), 'pck');
  writeFileSync(join(dir, 'godot-bin'), 'godot');
  return { dir, web, pck: join(dir, 'runtime-preview.pck'), godot: join(dir, 'godot-bin'), out: join(dir, 'res') };
}

describe('stage-preview-runtime (M6-14)', () => {
  it('põe o export Web, o .pck e o Godot onde o processo nativo procura', () => {
    const r = rig();
    const staged = stagePreviewRuntime({ ...r, platform: 'linux' });
    expect(staged).toContain('runtime-preview/index.html');
    expect(staged).toContain('runtime-preview/runtime-preview.pck');
    expect(staged).toContain('godot/godot');
    expect(readFileSync(join(r.out, 'runtime-preview', 'index.wasm'), 'utf8')).toBe('index.wasm');
    expect(statSync(join(r.out, 'godot', 'godot')).mode & 0o111).not.toBe(0);
  });

  it('o binário do Windows se chama godot.exe', () => {
    const r = rig();
    expect(stagePreviewRuntime({ ...r, platform: 'win32' })).toContain('godot/godot.exe');
  });

  it('recusa um export Web incompleto', () => {
    const r = rig(['index.html']);
    expect(() => stagePreviewRuntime(r)).toThrow(/index\.js/);
  });

  it('recusa caminhos que nunca entram num artefato', () => {
    const r = rig(['index.html', 'index.js', 'index.wasm', 'tests/x.json', 'README.md']);
    expect(() => stagePreviewRuntime(r)).toThrow(/nunca entram/);
  });

  it('recusa um arquivo que não existe', () => {
    const r = rig();
    expect(() => stagePreviewRuntime({ ...r, godot: join(r.dir, 'nao-existe') })).toThrow(/--godot/);
  });
});
