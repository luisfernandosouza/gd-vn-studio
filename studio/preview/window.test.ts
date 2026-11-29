import { describe, expect, it, vi } from 'vitest';
import { WindowTransport, type SocketLike } from './window-transport';
import { DEFAULT_PREFERENCES, parsePreferences } from './preferences';
import { windowUrls } from './urls';
import { PreviewSession } from './session';
import { doubleTransport } from './transport';
import { demoMemoryFs, PROJECT_ROOT, PLUGIN_DIR } from './testing';
import { readProjectInput } from './project-input';

function fakeSocket() {
  const sockets: (SocketLike & { sent: string[] })[] = [];
  const create = () => {
    const s: SocketLike & { sent: string[] } = {
      sent: [],
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(t) {
        s.sent.push(t);
      },
      close() {},
    };
    sockets.push(s);
    return s;
  };
  return { sockets, create };
}

describe('WindowTransport (PP §1.2)', () => {
  it('guarda as mensagens até abrir e entrega as do runtime', () => {
    const { sockets, create } = fakeSocket();
    const t = new WindowTransport({ port: 5555, createSocket: create });
    const got: string[] = [];
    t.onmessage = (m) => got.push(m);
    t.send('a');
    sockets[0]!.onopen?.();
    t.send('b');
    sockets[0]!.onmessage?.({ data: 'resp' });
    expect(sockets[0]!.sent).toEqual(['a', 'b']);
    expect(got).toEqual(['resp']);
  });

  it('tenta de novo enquanto o runtime sobe e avisa o fechamento 4401 depois de aberto', async () => {
    vi.useFakeTimers();
    const { sockets, create } = fakeSocket();
    const t = new WindowTransport({ port: 5555, createSocket: create, retryMs: 10 });
    const closed: [number, string][] = [];
    t.onclose = (c, r) => closed.push([c, r]);
    sockets[0]!.onclose?.({ code: 1006 });
    await vi.advanceTimersByTimeAsync(20);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen?.();
    sockets[1]!.onclose?.({ code: 4401, reason: 'x' });
    expect(closed).toEqual([[4401, 'x']]);
    vi.useRealTimers();
  });

  it('conta uma conexão recusada que só dispara `error` (Node) e não repete o aviso', async () => {
    vi.useFakeTimers();
    const { sockets, create } = fakeSocket();
    const t = new WindowTransport({ port: 5555, createSocket: create, retryMs: 10 });
    sockets[0]!.onerror?.();
    sockets[0]!.onclose?.({ code: 1006 }); // navegador: error e close da mesma tentativa
    await vi.advanceTimersByTimeAsync(20);
    expect(sockets).toHaveLength(2);
    t.close();
    vi.useRealTimers();
  });

  it('desiste quando o processo do runtime morreu', async () => {
    const { sockets, create } = fakeSocket();
    const t = new WindowTransport({ port: 5555, createSocket: create, alive: async () => false });
    const closed: number[] = [];
    t.onclose = (c) => closed.push(c);
    sockets[0]!.onclose?.({ code: 1006 });
    await vi.waitFor(() => expect(closed).toEqual([1006]));
    expect(sockets).toHaveLength(1);
  });
});

describe('preferências', () => {
  it('valida a porta do depurador e usa 6007 por padrão', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences({ developerMode: true, debugPort: 7000, keepSaves: true })).toEqual({ developerMode: true, debugPort: 7000, keepSaves: true });
    expect(parsePreferences({ debugPort: 80 }).debugPort).toBe(6007);
  });
});

describe('caminhos da janela', () => {
  it('usa caminhos absolutos no formato do sistema, sem vnpreview://', () => {
    expect(windowUrls('/home/a/vn')).toMatchObject({ assetsBase: '/home/a/vn/assets', bundlePath: '/home/a/vn/.vnstudio/preview/narrative' });
    expect(windowUrls('C:\\Users\\a\\vn\\').assetsBase).toBe('C:\\Users\\a\\vn\\assets');
  });
});

describe('sessão na janela', () => {
  it('manda o token no hello e bundle_path no load, sem user_files', async () => {
    const fs = demoMemoryFs();
    const transport = doubleTransport({ transport: 'window', token: 'segredo', platform: 'linux', helloTimeoutMs: null });
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const orig = transport.send.bind(transport);
    transport.send = (t: string) => {
      sent.push(JSON.parse(t) as never);
      orig(t);
    };
    const session = new PreviewSession({ fs, root: PROJECT_ROOT, transport, urls: windowUrls(PROJECT_ROOT), token: 'segredo', keepSaves: true });
    await session.open(() => readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }));
    expect(sent[0]!.params).toMatchObject({ token: 'segredo' });
    expect(sent[1]!.params).toMatchObject({ bundle_path: '/demo/.vnstudio/preview/narrative', assets_base: '/demo/assets', user_data: 'project' });
    expect(sent[1]!.params).not.toHaveProperty('user_files');
    expect(sent[1]!.params).not.toHaveProperty('bundle_url');
    expect(session.getSnapshot().status).toBe('ready');
  });

  it('token errado vira erro da sessão (4401)', async () => {
    const fs = demoMemoryFs();
    const transport = doubleTransport({ transport: 'window', token: 'certo', platform: 'linux', helloTimeoutMs: null });
    const session = new PreviewSession({ fs, root: PROJECT_ROOT, transport, urls: windowUrls(PROJECT_ROOT), token: 'errado', timeoutMs: 500 });
    await expect(session.open(() => readProjectInput(fs, PROJECT_ROOT, { pluginDirs: [PLUGIN_DIR] }))).rejects.toBeDefined();
    expect(session.getSnapshot().status).toBe('error');
  });
});
