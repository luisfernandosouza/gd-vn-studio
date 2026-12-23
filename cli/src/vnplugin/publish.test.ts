import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sriSha256 } from '../plugins/integrity.js';
import { deviceFlowLogin, resolveGithubToken, type GithubClient, type GithubRequest } from './github.js';
import { findPluginProject } from './project.js';
import { changelogEntry, parseRepository, publishPlugin, revokePlugin } from './publish.js';
import { runVnplugin } from './cli.js';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
const FISHING = join(REPO, 'plugins', 'fishing');
const VERSION = '1.0.1';
const TAG = `plugin-fishing-v${VERSION}`;

let tmp: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'vnplugin-publish-'));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });

/** editor/dist/ não fica no Git (#389): o teste põe um no lugar do compilado pela CI. */
async function compileEditor(pluginDir: string): Promise<void> {
  await mkdir(join(pluginDir, 'editor', 'dist'), { recursive: true });
  await writeFile(join(pluginDir, 'editor', 'dist', 'index.js'), 'export async function activate() {}\n');
}

/** Cópia do fishing num repositório Git próprio, com `repository` preenchido e a tag do monorepo no HEAD. */
async function fishingRepo(name: string, tag: string | null = TAG): Promise<string> {
  const root = join(tmp, name);
  await cp(FISHING, root, { recursive: true });
  const mf = join(root, 'vn_plugins', 'fishing', 'plugin.json');
  const m = JSON.parse(await readFile(mf, 'utf8'));
  m.repository = 'https://github.com/acme/vn-plugins';
  await writeFile(mf, `${JSON.stringify(m, null, 2)}\n`);
  await compileEditor(join(root, 'vn_plugins', 'fishing'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  if (tag) git(root, 'tag', tag);
  return root;
}

interface Call {
  method: string;
  url: string;
  req?: GithubRequest;
}
function fakeGithub(routes: (c: Call) => { status: number; json?: unknown } | undefined): GithubClient & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async request(method, url, req) {
      const c: Call = { method, url, ...(req ? { req } : {}) };
      calls.push(c);
      const r = routes(c);
      if (!r) throw new Error(`rota não prevista: ${method} ${url}`);
      return { status: r.status, json: r.json };
    },
  };
}
const ok = async (_p: unknown) => 0;

describe('publish', () => {
  it('publica o fishing numa Release de teste, com o pacote e o integrity nas notas', async () => {
    const root = await fishingRepo('ok');
    const project = await findPluginProject(root);
    const gh = fakeGithub((c) => {
      if (c.method === 'GET') return { status: 404 };
      if (c.url.endsWith('/releases')) return { status: 201, json: { html_url: 'https://github.com/acme/vn-plugins/releases/tag/' + TAG, upload_url: 'https://uploads.github.com/repos/acme/vn-plugins/releases/7/assets{?name,label}' } };
      if (c.url.startsWith('https://uploads.github.com/')) return { status: 201, json: { browser_download_url: 'https://github.com/acme/vn-plugins/releases/download/' + TAG + `/vnstudio.fishing-${VERSION}.vnplugin` } };
      return undefined;
    });
    const lines: string[] = [];
    const r = await publishPlugin({ project, tagPrefix: 'plugin-fishing-v', client: async () => gh, out: (s) => lines.push(s), runTests: ok });
    expect(r.tag).toBe(TAG);
    const create = gh.calls.find((c) => c.method === 'POST' && c.url.endsWith('/releases'))!;
    const body = create.req!.body as Record<string, string>;
    expect(body.tag_name).toBe(TAG);
    expect(body.target_commitish).toBe(git(root, 'rev-parse', 'HEAD').trim());
    expect(body.body).toContain('extensão do editor compilada');
    const upload = gh.calls.find((c) => c.url.startsWith('https://uploads.github.com/'))!;
    expect(upload.url).toBe(`https://uploads.github.com/repos/acme/vn-plugins/releases/7/assets?name=vnstudio.fishing-${VERSION}.vnplugin`);
    expect(sriSha256(upload.req!.raw!)).toBe(r.integrity);
    expect(body.body).toContain(r.integrity);
    expect(lines.join('\n')).toContain(`vnplugin install github:acme/vn-plugins --id vnstudio.fishing --version ${VERSION}`);
    expect(lines.join('\n')).not.toMatch(/pull request/i);
  });

  it('recusa árvore suja, tag ausente ou fora do HEAD, sem CHANGELOG da versão e Release já existente', async () => {
    const run = async (root: string, extra: Partial<Parameters<typeof publishPlugin>[0]> = {}) =>
      publishPlugin({ project: await findPluginProject(root), tagPrefix: 'plugin-fishing-v', client: async () => fakeGithub(() => ({ status: 404 })), out: () => undefined, runTests: ok, ...extra });

    const dirty = await fishingRepo('dirty');
    await writeFile(join(dirty, 'novo.txt'), 'x');
    await expect(run(dirty)).rejects.toThrow(/alterações/);

    await expect(run(await fishingRepo('notag', null))).rejects.toThrow(`tag ${TAG} não existe`);

    const moved = await fishingRepo('moved');
    await writeFile(join(moved, 'a.txt'), 'x');
    git(moved, 'add', '-A');
    git(moved, 'commit', '-q', '-m', 'depois da tag');
    await expect(run(moved)).rejects.toThrow(/aponta para/);

    const nolog = await fishingRepo('nolog', null);
    const cl = join(nolog, 'vn_plugins', 'fishing', 'CHANGELOG.md');
    await writeFile(cl, '# Changelog\n\n## 0.9.0\n\n- antiga\n');
    git(nolog, 'commit', '-qam', 'cl');
    git(nolog, 'tag', TAG);
    await expect(run(nolog)).rejects.toThrow(`CHANGELOG.md não tem entrada para a versão ${VERSION}`);

    const exists = await fishingRepo('exists');
    await expect(run(exists, { client: async () => fakeGithub(() => ({ status: 200, json: {} })) })).rejects.toThrow(/já existe uma Release/);

    await expect(run(exists, { runTests: async () => 1 })).rejects.toThrow(/testes falharam/);
  });

  it('exige repository no manifesto e aceita --dry-run sem tocar na rede', async () => {
    const root = await fishingRepo('norepo');
    const mf = join(root, 'vn_plugins', 'fishing', 'plugin.json');
    const m = JSON.parse(await readFile(mf, 'utf8'));
    delete m.repository;
    await writeFile(mf, `${JSON.stringify(m, null, 2)}\n`);
    git(root, 'commit', '-qam', 'sem repository');
    git(root, 'tag', '-f', TAG);
    const project = await findPluginProject(root);
    const base = { project, tagPrefix: 'plugin-fishing-v', out: () => undefined, runTests: ok, client: async (): Promise<GithubClient> => { throw new Error('rede não deveria ser usada'); } };
    await expect(publishPlugin(base)).rejects.toThrow(/repository/);
    const r = await publishPlugin({ ...base, repo: 'acme/vn-plugins', dryRun: true });
    expect(r.integrity).toMatch(/^sha256-/);
    expect(r.releaseUrl).toBeUndefined();
  });

  it('o CLI imprime erro e sai com 1 quando a pré-condição falha', async () => {
    const root = await fishingRepo('cli', null);
    const errs: string[] = [];
    const code = await runVnplugin(['publish', '--dir', root, '--tag-prefix', 'plugin-fishing-v', '--dry-run'], () => undefined, (s) => errs.push(s));
    expect(code).toBe(1);
    expect(errs.join('\n')).toContain(`tag ${TAG} não existe`);
  });
});

describe('revoke', () => {
  const catalog = {
    catalog_version: 1,
    plugins: [{ id: 'vnstudio.fishing', namespace: 'fishing', versions: [{ version: '1.0.0', url: 'u', integrity: 'sha256-x', state: 'published', trust: 'official' }] }],
  };
  const route = (cat: unknown) =>
    fakeGithub((c) => {
      if (c.url.includes('/contents/catalog/official.json') && c.method === 'GET') return { status: 200, json: { sha: 'abc', content: Buffer.from(JSON.stringify(cat)).toString('base64') } };
      if (c.url.endsWith('/git/ref/heads/main')) return { status: 200, json: { object: { sha: 'base123' } } };
      if (c.url.endsWith('/git/refs')) return { status: 201, json: {} };
      if (c.method === 'PUT') return { status: 200, json: {} };
      if (c.url.endsWith('/pulls')) return { status: 201, json: { html_url: 'https://github.com/luisfernandosouza/gd-vn-studio/pull/999' } };
      return undefined;
    });

  it('abre o PR que marca a versão como revoked com o motivo', async () => {
    const gh = route(catalog);
    const lines: string[] = [];
    const r = await revokePlugin({ id: 'vnstudio.fishing', version: '1.0.0', reason: 'save corrompido', client: async () => gh, out: (s) => lines.push(s) });
    expect(r.pullRequestUrl).toMatch(/pull\/999$/);
    expect((gh.calls.find((c) => c.url.endsWith('/git/refs'))!.req!.body as Record<string, string>).sha).toBe('base123');
    const put = gh.calls.find((c) => c.method === 'PUT')!.req!.body as Record<string, string>;
    expect(put.branch).toBe('revoke/vnstudio.fishing-1.0.0');
    expect(put.sha).toBe('abc');
    const written = JSON.parse(Buffer.from(put.content!, 'base64').toString('utf8'));
    expect(written.plugins[0].versions[0].revoked).toEqual({ reason: 'save corrompido' });
  });

  it('recusa plugin de terceiros, versão inexistente, já revogada e motivo vazio', async () => {
    const call = (o: Partial<Parameters<typeof revokePlugin>[0]>, cat: unknown = catalog) =>
      revokePlugin({ id: 'vnstudio.fishing', version: '1.0.0', reason: 'x', client: async () => route(cat), out: () => undefined, ...o });
    await expect(call({ id: 'acme.quiz' })).rejects.toThrow(/só plugins oficiais/);
    await expect(call({ version: '2.0.0' })).rejects.toThrow(/não tem a versão 2\.0\.0/);
    await expect(call({ reason: '  ' })).rejects.toThrow(/--reason/);
    const revoked = structuredClone(catalog);
    (revoked.plugins[0]!.versions[0] as Record<string, unknown>).revoked = { reason: 'antes' };
    await expect(call({}, revoked)).rejects.toThrow(/já está revogada: antes/);
    await expect(call({ id: 'vnstudio.outro' })).rejects.toThrow(/não está em catalog/);
  });
});

describe('auxiliares', () => {
  it('changelogEntry e parseRepository', () => {
    expect(changelogEntry('# C\n\n## [1.1.0]\n\n- b\n\n## 1.0.0\n\n- a\n', '1.0.0')).toBe('- a');
    expect(changelogEntry('# C\n\n## 1.0.0\n', '1.0.0')).toBeUndefined();
    expect(parseRepository('https://github.com/acme/x.git')).toEqual({ owner: 'acme', repo: 'x' });
    expect(() => parseRepository('')).toThrow();
  });

  it('o token vem do ambiente, depois do gh, depois do fluxo de dispositivo', async () => {
    expect(await resolveGithubToken({ env: { GH_TOKEN: 'a' }, gh: async () => 'b' })).toBe('a');
    expect(await resolveGithubToken({ env: {}, gh: async () => 'b' })).toBe('b');
    expect(await resolveGithubToken({ env: {}, gh: async () => undefined, device: async () => 'c' })).toBe('c');
    await expect(resolveGithubToken({ env: {}, gh: async () => undefined })).rejects.toThrow(/sem credencial/);
  });

  it('fluxo de dispositivo espera a autorização e mostra o código', async () => {
    const answers = [{ device_code: 'D', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 0, expires_in: 60 }, { error: 'authorization_pending' }, { access_token: 'tok' }];
    const fetchFn = (async () => ({ json: async () => answers.shift() })) as unknown as typeof fetch;
    let shown = '';
    const t = await deviceFlowLogin({ clientId: 'cid', fetchFn, sleep: async () => undefined, prompt: (c) => (shown = c) });
    expect(t).toBe('tok');
    expect(shown).toBe('ABCD-1234');
  });
});
