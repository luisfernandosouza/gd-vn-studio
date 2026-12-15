// Cliente mínimo do protocolo W3C WebDriver para falar com o `tauri-driver` (F7.1, #333). Sem dependências.
const BASE = process.env.TAURI_DRIVER_URL ?? 'http://127.0.0.1:4444';

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${json?.value?.message ?? res.status}`);
  return json.value;
}

const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';

export class Session {
  constructor(id) {
    this.id = id;
  }
  static async start(application) {
    const value = await call('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application } } } });
    return new Session(value.sessionId);
  }
  async stop() {
    await call('DELETE', `/session/${this.id}`).catch(() => undefined);
  }
  req(method, path, body) {
    return call(method, `/session/${this.id}${path}`, body);
  }
  /** Executa um script na página; os argumentos entram como `arguments[i]`. */
  script(source, ...args) {
    return this.req('POST', '/execute/sync', { script: source, args });
  }
  async find(css) {
    const el = await this.req('POST', '/element', { using: 'css selector', value: css });
    return new Element(this, el[ELEMENT]);
  }
  async exists(css) {
    const list = await this.req('POST', '/elements', { using: 'css selector', value: css });
    return list.length > 0;
  }
  async refresh() {
    await this.req('POST', '/refresh', {});
  }
  /** Espera até `check()` devolver algo verdadeiro (o app é assíncrono: disco, IPC). */
  async until(what, check, ms = 15000) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      try {
        const v = await check();
        if (v) return v;
      } catch (e) {
        last = e;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`tempo esgotado esperando: ${what}${last ? ` (${last.message})` : ''}`);
  }
  /** Digita teclas na página inteira (atalhos), p. ex. ['', 'k'] para Ctrl+K. */
  async chord(...keys) {
    await this.req('POST', '/actions', {
      actions: [
        {
          type: 'key',
          id: 'kbd',
          actions: [...keys.map((value) => ({ type: 'keyDown', value })), ...[...keys].reverse().map((value) => ({ type: 'keyUp', value }))],
        },
      ],
    });
  }
}

export class Element {
  constructor(session, id) {
    this.s = session;
    this.id = id;
  }
  click() {
    return this.s.req('POST', `/element/${this.id}/click`, {});
  }
  type(text) {
    return this.s.req('POST', `/element/${this.id}/value`, { text });
  }
  clear() {
    return this.s.req('POST', `/element/${this.id}/clear`, {});
  }
  text() {
    return this.s.req('GET', `/element/${this.id}/text`);
  }
  prop(name) {
    return this.s.req('GET', `/element/${this.id}/property/${name}`);
  }
  attr(name) {
    return this.s.req('GET', `/element/${this.id}/attribute/${name}`);
  }
}

export const Key = { CONTROL: '', ENTER: '', ESCAPE: '' };
