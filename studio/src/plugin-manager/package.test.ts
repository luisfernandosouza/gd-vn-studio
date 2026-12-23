import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readPackageFile, readPackageManifest } from './package';

const manifest = strToU8(JSON.stringify({ id: 'acme.quiz', namespace: 'quiz', version: '1.0.0' }));
// `new Uint8Array`: o fflate trata como pasta o que não for do `Uint8Array` do mesmo contexto (jsdom)
const zip = (extra: Record<string, Uint8Array>) =>
  zipSync({ 'plugin.json': new Uint8Array(manifest), ...extra });

describe('leitura de pacote no Studio (Plugin SDK §2.1)', () => {
  it('lê um pacote normal', () => {
    expect(readPackageManifest(zip({ 'runtime/a.gd': new Uint8Array(strToU8('a')) })).id).toBe('acme.quiz');
  });

  it('recusa o pacote inteiro com caminho que sai da pasta', () => {
    expect(() => readPackageManifest(zip({ '../fora': new Uint8Array([1]) }))).toThrow(/caminho não permitido/);
  });

  it('recusa a bomba de descompressão, também ao ler outro arquivo', () => {
    const bomb = zip({ 'runtime/zero.bin': new Uint8Array(20 * 1024 * 1024) });
    expect(() => readPackageFile(bomb, 'plugin.json')).toThrow(/compressão suspeita/);
  });
});
