import { strToU8 as encode, zipSync } from 'fflate';

/** `new Uint8Array` do ambiente de teste: no jsdom, o do fflate (Node) seria tomado por uma pasta. */
const strToU8 = (s: string): Uint8Array => new Uint8Array(encode(s));
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import type { PluginManagerIo } from './io';
import { sriSha256 } from './package';

export const ROOT = '/jogo';
export const CATALOG_URL = 'https://catalog.test/official.json';
export const FISHING_URL = 'https://github.com/luisfernandosouza/gd-vn-studio/releases/download/plugin-fishing-v1.0.0/vnstudio.fishing-1.0.0.vnplugin';

/** Completa o que o schema do manifesto exige e o teste não precisa escrever. */
function completeManifest(manifest: Record<string, unknown>): Record<string, unknown> {
  return {
    manifest_version: 1,
    name: manifest.id,
    license: 'MIT',
    default_locale: 'en',
    sdk: { runtime: '^1.0.0', editor: '^1.0.0' },
    compatibility: { runtime: '^1.0.0' },
    targets: ['runtime'],
    entrypoints: { runtime: 'runtime/main.gd' },
    ...manifest,
  };
}

/** Um `.vnplugin` mínimo (ZIP com `plugin.json` na raiz). */
export function makePackage(manifest: Record<string, unknown>, files: Record<string, string> = {}): Uint8Array {
  return zipSync({ 'plugin.json': strToU8(JSON.stringify(completeManifest(manifest))), 'README.md': strToU8('# plugin\n'), ...Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])) });
}

export const fishingManifest = {
  manifest_version: 1,
  id: 'vnstudio.fishing',
  namespace: 'fishing',
  name: 'Fishing Minigame',
  version: '1.0.0',
  capabilities: { runtime: ['events.emit', 'audio.play', 'ui.overlay'], editor: ['preview'] },
};

export class FakeNet {
  readonly files = new Map<string, Uint8Array>();
  readonly requests: string[] = [];
  online = true;
  http: PluginManagerIo['http'] = async (url) => {
    this.requests.push(url);
    if (!this.online) throw new (await import('../../../cli/src/plugins/errors')).NetworkError(`sem resposta de ${url}`);
    const body = this.files.get(url);
    return body ? { status: 200, body } : { status: 404, body: new Uint8Array() };
  };
  json(url: string, value: unknown): void {
    this.files.set(url, strToU8(JSON.stringify(value)));
  }
}

/** ProjectFs na memória com bytes: o que o app faz com os comandos nativos. */
export class MemoryIo extends MemoryFs {
  readonly blobs = new Map<string, Uint8Array>();
}

export function makeIo(net: FakeNet, fs: MemoryIo = new MemoryIo(), cacheRoot = '/cache/plugins'): PluginManagerIo {
  return {
    fs,
    bytes: {
      readBytes: async (p) => {
        const b = fs.blobs.get(p.replace(/\/+/g, '/'));
        if (!b) throw new Error(`${p}: arquivo não encontrado`);
        return b;
      },
      writeBytes: async (p, d) => {
        fs.blobs.set(p.replace(/\/+/g, '/'), d);
        await fs.writeText(p, `<bytes ${d.length}>`);
      },
    },
    http: net.http,
    githubToken: async () => undefined,
    cacheRoot,
    catalogUrl: CATALOG_URL,
    now: () => '2026-11-29T00:00:00.000Z',
  };
}

export function makeStore(io: PluginManagerIo, extra: Partial<LogicalDocument> = {}): DocumentStore {
  const doc = {
    project: { title: 'Seaside Story', chapters: ['c1'] },
    variables: {
      global: [
        { key: 'player_money', name: 'Dinheiro', type: 'integer', default: 0, access: { plugins_read: 'none', plugins_write: 'none' } },
        { key: 'mood', type: 'integer', default: 0 },
      ],
    },
    theme: {},
    plugins: {},
    ui: {},
    locales: {},
    assets: {},
    sets: {},
    characters: {},
    chapters: { c1: { id: 'c1', title: 'Praia' } },
    scenes: { s1: { id: 's1', chapter: 'c1', title: 'Chegada', nodes: [{ id: 'n', type: 'end' }] } },
    ...extra,
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: io.fs, root: ROOT, doc, disk, saveDelayMs: 1e9 });
}

/** Rede com o catálogo oficial e a Release do fishing, como na demo. */
export async function netWithFishing(extraManifests: Record<string, unknown>[] = [], extraFiles: Record<string, Record<string, string>> = {}): Promise<{ net: FakeNet; fishing: Uint8Array }> {
  const net = new FakeNet();
  const fishing = makePackage(fishingManifest);
  net.files.set(FISHING_URL, fishing);
  const plugins = [{ id: 'vnstudio.fishing', namespace: 'fishing', versions: [{ version: '1.0.0', url: FISHING_URL, integrity: await sriSha256(fishing), state: 'published', trust: 'official' }] }];
  for (const m of extraManifests) {
    const bytes = makePackage(m, extraFiles[String(m.id)]);
    const url = `https://example.test/${String(m.id)}-${String(m.version)}.vnplugin`;
    net.files.set(url, bytes);
    const version = { version: String(m.version), url, integrity: await sriSha256(bytes), state: 'published', trust: 'official' };
    const known = plugins.find((p) => p.id === m.id);
    if (known) known.versions.push(version);
    else plugins.push({ id: String(m.id), namespace: String(m.namespace), versions: [version] });
  }
  net.json(CATALOG_URL, { catalog_version: 1, plugins });
  return { net, fishing };
}
