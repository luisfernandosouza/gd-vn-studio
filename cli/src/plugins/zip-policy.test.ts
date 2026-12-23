import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { resolvePlugins } from '../build/cli.js';
import { PACKAGE_LIMITS, unsafePathReason, zipChecker } from './zip-policy.js';
import { extractEntries, readZip, writeZip } from './zip.js';

const zipWith = (...paths: string[]) => writeZip(paths.map((path) => ({ path, data: Buffer.from('x') })));

describe('política de leitura de pacotes (Plugin SDK §2.1)', () => {
  it.each([
    '../fora',
    '../../fora',
    'runtime/../../fora',
    'runtime/.. /fora',
    'runtime/.../fora',
    './a',
    '/etc/passwd',
    'C:/Windows/x',
    'a:b',
    'runtime\\..\\x',
    'runtime//x',
    'a\0b',
  ])('recusa o caminho %j', (path) => {
    expect(unsafePathReason(path)).toBeDefined();
    expect(() => readZip(zipWith('plugin.json', path))).toThrow(/caminho não permitido/);
  });

  it('aceita os caminhos normais', () => {
    for (const p of ['plugin.json', 'runtime/src/a.gd', 'runtime/.gdignore', 'editor/dist/', 'docs/guia de uso.md', 'runtime/a..b']) {
      expect(unsafePathReason(p), p).toBeUndefined();
    }
  });

  it('recusa entradas repetidas, também só na caixa', () => {
    expect(() => readZip(zipWith('runtime/A.gd', 'runtime/a.gd'))).toThrow(/repetida/);
  });

  it('recusa a bomba de descompressão antes de descompactar', () => {
    const bomb = writeZip([{ path: 'runtime/zero.bin', data: Buffer.alloc(20 * 1024 * 1024) }]);
    expect(bomb.length).toBeLessThan(100 * 1024);
    expect(() => readZip(bomb)).toThrow(/compressão suspeita/);
  });

  it('não deixa um tamanho declarado falso passar do limite', () => {
    const zip = zipWith('a');
    const real = Buffer.alloc(1024 * 1024);
    const packed = deflateRawSync(real);
    // entrada montada à mão: 1 MB de zeros que o cabeçalho diz ter 1 byte
    const local = zip.subarray(0, 30 + 1);
    const central = Buffer.from(zip.subarray(zip.indexOf(Buffer.from('PK\x01\x02'))));
    central.writeUInt32LE(packed.length, 20);
    const lied = Buffer.concat([local, packed, central]);
    lied.writeUInt32LE(local.length + packed.length, lied.length - 6);
    expect(() => readZip(lied)).toThrow(/CRC ou tamanho errado/);
  });

  it('limita o número de arquivos, o total e o tamanho do ZIP', () => {
    const c = zipChecker({ ...PACKAGE_LIMITS, maxEntries: 2, maxTotalBytes: 10 }, 1000);
    c.add('a', 4);
    c.add('b', 4);
    expect(() => c.add('c', 0)).toThrow(/mais de 2 arquivos/);
    expect(() => zipChecker({ ...PACKAGE_LIMITS, maxTotalBytes: 10 }, 1000).add('a', 11)).toThrow(/passa de/);
    expect(() => zipChecker(PACKAGE_LIMITS, 101 * 1024 * 1024)).toThrow(/100 MB/);
  });

  it('a extração recusa o destino fora da pasta', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vnzip-'));
    const dst = join(root, 'dst');
    await expect(extractEntries([{ path: '../fora', data: Buffer.from('x') }], dst)).rejects.toThrow(/fora da pasta/);
    expect(await readdir(root)).toEqual([]);
  });

  it('recusa o lock com id que sairia da pasta antes de abrir qualquer pacote', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vnlock-'));
    await mkdir(dir, { recursive: true });
    const entry = { version: '1.0.0', namespace: 'x', resolved: 'path:vendor/x.vnplugin', integrity: 'sha256-x', enabled: true };
    await writeFile(join(dir, 'plugin-lock.json'), JSON.stringify({ lock_version: 1, plugins: { '../../fora': entry } }));
    const r = await resolvePlugins(dir, [], true);
    expect(r.plugins).toEqual([]);
    expect(r.issues.map((i) => i.kind)).toEqual(['bad-lock']);
  });
});
