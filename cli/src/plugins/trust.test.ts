import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PluginCache } from './cache.js';
import { prepareDependencies, type PrepareOptions } from './dependencies.js';
import { sriSha256 } from './integrity.js';
import { machineId } from './machine-id.js';
import { parseTrustFile } from './trust.js';
import { writeZip } from './zip.js';

const CATALOG = 'https://exemplo.test/official.json';
const URL = 'https://exemplo.test/x.vnplugin';
const pkg = writeZip([{ path: 'plugin.json', data: Buffer.from('{"id":"acme.x","namespace":"x","version":"1.0.0"}') }]);
const integrity = sriSha256(pkg);

async function prepare(
  entry: Record<string, unknown>,
  o: { confirmed?: Record<string, unknown>; accept?: boolean; catalog?: unknown[]; offline?: boolean } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'vntrust-'));
  await mkdir(join(dir, 'vendor'));
  await writeFile(join(dir, 'vendor', 'x.vnplugin'), pkg);
  const cache = new PluginCache(join(dir, 'cache'));
  await cache.put('acme.x', '1.0.0', pkg);
  const index = { catalog_version: 1, plugins: o.catalog ?? [] };
  const opts: PrepareOptions = {
    projectDir: dir,
    lock: { lock_version: 1, plugins: { 'acme.x': { version: '1.0.0', namespace: 'x', integrity, enabled: true, ...entry } } } as never,
    export: true,
    ...(o.offline ? { offline: true } : {}),
    cache,
    http: async () => ({ status: 200, body: Buffer.from(JSON.stringify(index)) }),
    githubToken: async () => undefined,
    catalogUrl: CATALOG,
    trust: {
      confirmed: parseTrustFile(JSON.stringify({ trust_version: 1, confirmed: o.confirmed ?? {} })),
      machine: 'esta',
      acceptUnconfirmed: o.accept ?? false,
    },
  };
  return prepareDependencies(opts);
}

const codes = (r: Awaited<ReturnType<typeof prepare>>) => r.issues.filter((i) => i.level === 'error').map((i) => i.code);
const official = [{ id: 'acme.x', namespace: 'x', versions: [{ version: '1.0.0', url: URL, integrity, state: 'published', trust: 'official' }] }];
const vendored = { resolved: 'path:vendor/x.vnplugin', trust: 'official' };
const record = { version: '1.0.0', integrity, at: '2026-01-01' };

describe('confiança no build (SDK §4.3, B019)', () => {
  it('para num plugin local sem confirmação', async () => {
    expect(codes(await prepare({ resolved: 'path:vendor/x.vnplugin', trust: 'local' }))).toEqual(['B019']);
  });

  it('path: marcado como official continua local, mesmo que o catálogo tenha o pacote', async () => {
    const r = await prepare(vendored, { catalog: official });
    expect(codes(r)).toEqual(['B019']);
  });

  it('official de URL só vale com o catálogo confirmando o hash e o nível', async () => {
    const entry = { resolved: URL, trust: 'official' };
    expect(codes(await prepare(entry, { catalog: official }))).toEqual([]);
    expect(codes(await prepare(entry))).toEqual(['B019']);
    const other = [{ ...official[0], versions: [{ ...official[0]!.versions[0], integrity: 'sha256-outro' }] }];
    expect(codes(await prepare(entry, { catalog: other }))).toEqual(['B019']);
    expect(codes(await prepare(entry, { catalog: official, offline: true }))).toEqual(['B019']);
  });

  it('aceita a confirmação desta máquina, e só dela, para o mesmo pacote', async () => {
    const entry = { resolved: 'path:vendor/x.vnplugin', trust: 'local' };
    expect(codes(await prepare(entry, { confirmed: { 'acme.x': { ...record, machine: 'esta' } } }))).toEqual([]);
    // arquivo enviado junto com o projeto: sem máquina, ou de outra
    expect(codes(await prepare(entry, { confirmed: { 'acme.x': record } }))).toEqual(['B019']);
    expect(codes(await prepare(entry, { confirmed: { 'acme.x': { ...record, machine: 'outra' } } }))).toEqual(['B019']);
    expect(codes(await prepare(entry, { confirmed: { 'acme.x': { ...record, machine: 'esta', integrity: 'sha256-velho' } } }))).toEqual(['B019']);
  });

  it('pacote alterado não passa nem com confirmação', async () => {
    const r = await prepare({ resolved: 'path:vendor/x.vnplugin', trust: 'local', integrity: 'sha256-AAAA' }, { accept: true });
    expect(codes(r)).toEqual(['B002']);
  });

  it('--trust-plugins libera na CI', async () => {
    expect(codes(await prepare({ resolved: 'path:vendor/x.vnplugin', trust: 'local' }, { accept: true }))).toEqual([]);
  });

  it('o identificador da máquina é criado uma vez', async () => {
    const home = await mkdtemp(join(tmpdir(), 'vnhome-'));
    const a = await machineId(home);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(await machineId(home)).toBe(a);
  });
});
