// Processamento de assets e cache de import (BS §6, M5-07).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CompiledBundle } from '../bundle/compile.js';
import { bundleContentHash } from '../bundle/compile.js';
import type { JsonObject } from '../bundle/jcs.js';
import { AssetCache, importFileText, importFor, planAssets, processAssets, pruneBundle, referencedAssets, selectAssets, type Converter } from './assets.js';

const R = 'res://vn_content/assets/';
let tmp: string;
const put = (p: string, text = 'x'): void => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'vn-assets-'));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function fixture(): CompiledBundle {
  const bundle = {
    project: { locales: ['en', 'ja'], id: 'p' },
    scenes: { s1: { nodes: [{ type: 'background', asset: 'bg/used' }, { type: 'music', asset: 'mus/theme' }] } },
    theme: { fonts: { body: 'font/main', fallbacks: { ja: ['font/ja'], ko: ['font/ko'] } } },
    aliases: { 'bg/old_name': 'bg/used' },
    assets: {
      'bg/used': { type: 'background', path: `${R}bg/used.png`, renamed_from: ['bg/unused'] },
      'bg/unused': { type: 'background', path: `${R}bg/unused.png` },
      'bg/plugin_only': { type: 'background', path: `${R}bg/plugin.png`, always_include: true },
      'mus/theme': { type: 'audio_music', path: `${R}audio/theme.wav` },
      'voice/line': { type: 'audio_voice', path: `${R}audio/line.WAV` },
      'sfx/click': { type: 'audio_sfx', path: `${R}audio/click.wav` },
      'font/main': { type: 'font', path: `${R}fonts/main.ttf` },
      'font/ja': { type: 'font', path: `${R}fonts/ja.ttf` },
      'font/ko': { type: 'font', path: `${R}fonts/ko.ttf` },
      'preset/font_body': { type: 'font', path: 'res://vn_runtime/presets/fonts/NotoSans-Regular.ttf' },
    },
  } as unknown as JsonObject;
  bundle.content_hash = bundleContentHash(bundle);
  const licenses = {
    entries: [
      { kind: 'plugin', title: 'P' },
      { kind: 'asset', title: 'A', assets: ['bg/unused', 'bg/used'] },
      { kind: 'asset', title: 'B', assets: ['bg/unused'] },
    ],
  };
  return { bundle, locales: {}, plugins: { plugins: {} }, licenses } as unknown as CompiledBundle;
}

describe('seleção (BS §6.1)', () => {
  it('fica com o referenciado, o always_include e o extra; o resto é B008', () => {
    const c = fixture();
    const sel = selectAssets(c.bundle as unknown as JsonObject, ['sfx/click']);
    expect([...sel.keep].sort()).toEqual(['bg/plugin_only', 'bg/used', 'font/ja', 'font/main', 'mus/theme', 'preset/font_body', 'sfx/click']);
    expect(sel.unused).toEqual(['bg/unused', 'font/ko', 'voice/line']);
  });
  it('a substituta do modo stream entra se o original entra (#394)', () => {
    const b = fixture().bundle as unknown as JsonObject;
    const assets = b.assets as Record<string, JsonObject>;
    assets['bg/used']!.censored = { replace_with: 'bg/safe' };
    assets['bg/plugin_only']!.censored = { replace_with: 'bg/plugin_safe' };
    assets['bg/unused']!.censored = { replace_with: 'bg/unused_safe' };
    for (const id of ['bg/safe', 'bg/plugin_safe', 'bg/unused_safe']) assets[id] = { type: 'background', path: `${R}${id}.png` };
    const sel = selectAssets(b);
    expect(sel.keep.has('bg/safe')).toBe(true);
    expect(sel.keep.has('bg/plugin_safe')).toBe(true);
    expect(sel.unused).toContain('bg/unused_safe');
  });
  it('aliases e renamed_from não contam como uso; fallback só dos idiomas do build', () => {
    const b = fixture().bundle as unknown as JsonObject;
    const refs = referencedAssets(b, new Set(Object.keys(b.assets as JsonObject)));
    expect(refs.has('bg/unused')).toBe(false);
    expect(refs.has('font/ko')).toBe(false);
    expect(refs.has('font/ja')).toBe(true);
  });
  it('a poda refaz o content_hash e tira o asset sem uso de licenses.json', () => {
    const c = fixture();
    const sel = selectAssets(c.bundle as unknown as JsonObject);
    const plans = planAssets(c.bundle as unknown as JsonObject, sel.keep, true);
    const p = pruneBundle(c, sel.keep, plans);
    const b = p.bundle as unknown as JsonObject;
    expect(Object.keys(b.assets as JsonObject)).not.toContain('bg/unused');
    expect(b.content_hash).toBe(bundleContentHash(b));
    expect(b.content_hash).not.toBe((c.bundle as unknown as JsonObject).content_hash);
    expect((p.licenses as unknown as { entries: JsonObject[] }).entries).toEqual([{ kind: 'plugin', title: 'P' }, { kind: 'asset', title: 'A', assets: ['bg/used'] }]);
    // o original não é alterado
    expect(Object.keys((c.bundle as unknown as JsonObject).assets as JsonObject)).toContain('bg/unused');
  });
});

describe('conversões (BS §6.2)', () => {
  it('o WAV convertido não toma o nome do .ogg de outro asset', () => {
    const at = (type: string, path: string) => ({ type, path: `${R}${path}` });
    const bundle = { assets: { a: at('audio_music', 'm/tema.wav'), b: at('audio_music', 'm/tema.ogg'), c: at('audio_voice', 'm/TEMA.wav'), d: at('audio_music', 'm/tema.wav') } } as unknown as JsonObject;
    const to = Object.fromEntries(planAssets(bundle, new Set(['a', 'b', 'c', 'd']), true).map((p) => [p.id, p.to]));
    expect(to).toEqual({ a: 'm/tema.wav.ogg', b: 'm/tema.ogg', c: 'm/TEMA.wav_2.ogg', d: 'm/tema.wav.ogg' });
  });

  it('WAV de música e voz vira .ogg no plano e no bundle; sfx fica; sem conversor o WAV fica', () => {
    const c = fixture();
    const keep = new Set(['mus/theme', 'voice/line', 'sfx/click']);
    const plans = planAssets(c.bundle as unknown as JsonObject, keep, true);
    expect(plans.map((p) => `${p.id}:${p.to}`)).toEqual(['mus/theme:audio/theme.ogg', 'voice/line:audio/line.ogg', 'sfx/click:audio/click.wav']);
    const p = pruneBundle(c, keep, plans);
    expect(((p.bundle as unknown as JsonObject).assets as Record<string, JsonObject>)['mus/theme']!.path).toBe(`${R}audio/theme.ogg`);
    expect(planAssets(c.bundle as unknown as JsonObject, keep, false).map((x) => x.to)).toContain('audio/theme.wav');
  });
  it('import: textures lossless/lossy, loop na música, override campo a campo', () => {
    expect(importFor('background', 'a.png', 'lossless', undefined)!.params).toEqual({ 'compress/mode': 0, 'mipmaps/generate': false });
    expect(importFor('sprite', 'a.png', 'lossy', undefined)!.params).toMatchObject({ 'compress/mode': 1, 'compress/lossy_quality': 0.85 });
    expect(importFor('image', 'a.svg', 'lossless', undefined)!.params['svg/scale']).toBe(1);
    expect(importFor('audio_music', 'a.ogg', 'lossless', undefined)!.params).toEqual({ loop: true });
    expect(importFor('audio_voice', 'a.ogg', 'lossless', undefined)!.params).toEqual({});
    expect(importFor('audio_sfx', 'a.wav', 'lossless', undefined)).toBeUndefined();
    // MP3 e WAV de música repetem no jogo como no Preview (vn_asset_decoder.gd); o import do WAV não tem `loop`.
    expect(importFor('audio_music', 'a.mp3', 'lossless', { loop_offset: 1.5 })).toEqual({ importer: 'mp3', type: 'AudioStreamMP3', params: { loop: true, loop_offset: 1.5 } });
    expect(importFor('audio_music', 'a.wav', 'lossless', undefined)!.params).toEqual({ 'edit/loop_mode': 2, 'edit/loop_begin': 0, 'edit/loop_end': -1 });
    expect(importFor('audio_music', 'a.wav', 'lossless', { loop: false })!.params).toEqual({});
    // O campo `import` vale também para o efeito sonoro, que sem ele fica no padrão do Godot.
    expect(importFor('audio_sfx', 'a.wav', 'lossless', { edit: { trim: true } })).toEqual({ importer: 'wav', type: 'AudioStreamWAV', params: { 'edit/trim': true } });
    expect(importFor('video', 'a.ogv', 'lossless', undefined)).toBeUndefined();
    expect(importFor('background', 'a.png', 'lossy', { 'compress/lossy_quality': 0.5, mipmaps: { generate: true } })!.params).toMatchObject({ 'compress/lossy_quality': 0.5, 'mipmaps/generate': true });
    expect(importFileText(importFor('font', 'f.ttf', 'lossless', undefined)!)).toContain('multichannel_signed_distance_field=false');
  });
});

describe('processAssets e cache (BS §6.3)', () => {
  const fakeConvert = (calls: string[]): Converter => async (input, output) => {
    calls.push(input);
    writeFileSync(output, `ogg:${readFileSync(input, 'utf8')}`);
  };

  async function build(name: string, cache: AssetCache, calls: string[], png = 'png') {
    const project = join(tmp, 'proj');
    put(join(project, 'assets', 'audio', 'theme.wav'), 'wav-theme');
    put(join(project, 'assets', 'bg', 'used.png'), png);
    const c = fixture();
    const keep = new Set(['bg/used', 'mus/theme']);
    const plans = planAssets(c.bundle as unknown as JsonObject, keep, true);
    const out = join(tmp, name);
    const r = await processAssets({
      projectDir: project,
      stagingDir: out,
      outDir: join(out, 'vn_content', 'assets'),
      plans,
      textures: 'lossy',
      assets: (pruneBundle(c, keep, plans).bundle as unknown as JsonObject).assets as JsonObject,
      cache,
      convert: fakeConvert(calls),
    });
    return { out, r };
  }

  it('converte, avisa B009, escreve os .import e o segundo build reaproveita a conversão', async () => {
    const cache = new AssetCache(join(tmp, 'cache'));
    const calls: string[] = [];
    const a = await build('b1', cache, calls);
    expect(a.r.warnings[0]).toMatch(/^B009 mus\/theme/);
    expect(readFileSync(join(a.out, 'vn_content/assets/audio/theme.ogg'), 'utf8')).toBe('ogg:wav-theme');
    expect(existsSync(join(a.out, 'vn_content/assets/audio/theme.wav'))).toBe(false);
    expect(readFileSync(join(a.out, 'vn_content/assets/audio/theme.ogg.import'), 'utf8')).toContain('loop=true');
    expect(readFileSync(join(a.out, 'vn_content/assets/bg/used.png.import'), 'utf8')).toContain('compress/mode=1');
    expect(calls).toHaveLength(1);
    await build('b2', cache, calls);
    expect(calls).toHaveLength(1);
    expect(cache.stats).toMatchObject({ convertedHits: 1, convertedMisses: 1 });
  });

  it('guarda o .godot/imported/ e restaura só o que não mudou', async () => {
    const cache = new AssetCache(join(tmp, 'cache-import'));
    const a = await build('i1', cache, []);
    // simula o import do Godot: completa o .import e cria o arquivo importado
    for (const [file, imp] of [['bg/used.png', 'used.png-aaa.ctex'], ['audio/theme.ogg', 'theme.ogg-bbb.oggvorbisstr']] as const) {
      const p = join(a.out, 'vn_content/assets', `${file}.import`);
      writeFileSync(p, `${readFileSync(p, 'utf8')}\n[remap]\npath="res://.godot/imported/${imp}"\ndest_files=["res://.godot/imported/${imp}"]\n`);
      put(join(a.out, '.godot/imported', imp), `imp:${imp}`);
    }
    await cache.save(a.out);

    const second = new AssetCache(join(tmp, 'cache-import'));
    const b = await build('i2', second, []);
    await second.restore(b.out);
    expect(second.stats.restored).toBe(2);
    expect(readFileSync(join(b.out, '.godot/imported/used.png-aaa.ctex'), 'utf8')).toBe('imp:used.png-aaa.ctex');

    // um arquivo muda: só ele é reimportado
    const third = new AssetCache(join(tmp, 'cache-import'));
    const c = await build('i3', third, [], 'png-novo');
    await third.restore(c.out);
    expect(third.stats).toMatchObject({ restored: 1, missed: 1 });
    expect(existsSync(join(c.out, '.godot/imported/used.png-aaa.ctex'))).toBe(false);
  });
});
