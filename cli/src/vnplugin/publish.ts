import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sriSha256 } from '../plugins/integrity.js';
import { packPluginFolder } from '../plugins/pack.js';
import { parseCatalog, type CatalogIndex } from '../plugins/catalog.js';
import { GithubError, type GithubClient } from './github.js';
import { runValidatePlugin, testPlugin } from './commands.js';
import type { PluginProject } from './project.js';

const git = promisify(execFile);

/** Repositório do índice oficial (spec 09 §1, decisão D11): o monorepo do produto. */
export const OFFICIAL_CATALOG_REPO = { owner: 'luisfernandosouza', repo: 'gd-vn-studio', path: 'catalog/official.json', branch: 'main' } as const;
export const OFFICIAL_PUBLISHER = 'vnstudio';

export class PublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublishError';
  }
}

export interface RepoRef {
  owner: string;
  repo: string;
}

/** `https://github.com/<owner>/<repo>[.git]` ou `<owner>/<repo>`. */
export function parseRepository(s: string): RepoRef {
  const m = /^(?:https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(s.trim());
  if (!m) throw new PublishError(`repositório do GitHub inválido: ${s}`);
  return { owner: m[1]!, repo: m[2]! };
}

/** Trecho do CHANGELOG da versão (`## 1.0.0` ou `## [1.0.0]`), até o próximo `## `. `undefined` se não houver. */
export function changelogEntry(changelog: string, version: string): string | undefined {
  const lines = changelog.split(/\r?\n/);
  const head = (l: string) => /^##\s+\[?v?([^\]\s]+)\]?/.exec(l);
  const start = lines.findIndex((l) => head(l)?.[1] === version);
  if (start < 0) return undefined;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  const body = lines.slice(start + 1, end).join('\n').trim();
  return body === '' ? undefined : body;
}

export interface GitInfo {
  /** Árvore de trabalho sem alterações nem arquivos novos. */
  clean: boolean;
  head: string;
  /** Commit para o qual a tag aponta, se ela existir. */
  tagCommit?: string;
}

export type GitProbe = (dir: string, tag: string) => Promise<GitInfo>;

export const probeGit: GitProbe = async (dir, tag) => {
  const g = async (...args: string[]) => (await git('git', ['-C', dir, ...args])).stdout.trim();
  try {
    const clean = (await g('status', '--porcelain')) === '';
    const head = await g('rev-parse', 'HEAD');
    const tagCommit = await g('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`).catch(() => undefined);
    return { clean, head, ...(tagCommit ? { tagCommit } : {}) };
  } catch (e) {
    throw new PublishError(`não consegui ler o Git de ${dir}: ${(e as Error).message}`);
  }
};

export interface PublishOptions {
  project: PluginProject;
  /** Prefixo da tag (padrão `v`; no monorepo, `plugin-<namespace>-v`). */
  tagPrefix?: string;
  /** Repositório de destino; padrão: `repository` do manifesto. */
  repo?: string;
  godot?: string;
  dryRun?: boolean;
  /** Obtém o cliente do GitHub (só chamado depois das pré-condições e fora do `--dry-run`). */
  client: () => Promise<GithubClient>;
  out: (s: string) => void;
  git?: GitProbe;
  /** Troca os testes e a validação nos testes unitários. */
  runTests?: (p: PluginProject) => Promise<number>;
}

export interface PublishResult {
  tag: string;
  assetName: string;
  integrity: string;
  releaseUrl?: string;
  assetUrl?: string;
}

/**
 * `vnplugin publish` (SDK §13.5, passos 1 a 3). No v1 não há catálogo de terceiros (D11): não abre pedido ao
 * catálogo e termina mostrando como instalar por `github:`.
 */
export async function publishPlugin(o: PublishOptions): Promise<PublishResult> {
  const { project: p, out } = o;
  const m = p.manifest;
  const tag = `${o.tagPrefix ?? 'v'}${m.version}`;

  // 1. Pré-condições locais
  const declared = o.repo ?? (m as { repository?: string }).repository;
  if (!declared) throw new PublishError('o manifesto não tem `repository`; preencha o campo (SDK §13.5) antes de publicar');
  const target = parseRepository(declared);
  const info = await (o.git ?? probeGit)(p.pluginDir, tag);
  if (!info.clean) throw new PublishError('a árvore do Git tem alterações; faça commit ou descarte antes de publicar');
  if (!info.tagCommit) throw new PublishError(`a tag ${tag} não existe; crie-a no commit a publicar (\`git tag ${tag}\`) — a versão do manifesto é ${m.version}`);
  if (info.tagCommit !== info.head) throw new PublishError(`a tag ${tag} aponta para ${info.tagCommit.slice(0, 7)}, mas o HEAD é ${info.head.slice(0, 7)}`);
  let changelog: string;
  try {
    changelog = await readFile(join(p.pluginDir, 'CHANGELOG.md'), 'utf8');
  } catch {
    throw new PublishError('falta CHANGELOG.md no plugin');
  }
  const notes = changelogEntry(changelog, m.version);
  if (notes === undefined) throw new PublishError(`o CHANGELOG.md não tem entrada para a versão ${m.version} (\`## ${m.version}\`)`);
  if ((await runValidatePlugin(p, { json: false }, () => undefined)) !== 0) throw new PublishError('o plugin tem erros; rode `vnplugin validate` e corrija antes de publicar');
  if (!o.dryRun) {
    const code = await (o.runTests ?? ((pp) => testPlugin(pp, o.godot ? { godot: o.godot } : {})))(p);
    if (code !== 0) throw new PublishError('os testes falharam; `vnplugin test` precisa estar verde para publicar');
  }

  // 3. Pacote (reprodutível)
  const zip = await packPluginFolder(p.pluginDir);
  const integrity = sriSha256(zip);
  const assetName = `${m.id}-${m.version}.vnplugin`;
  const body = `${notes}\n\n---\n\n\`integrity\`: \`${integrity}\`\n`;
  const result: PublishResult = { tag, assetName, integrity };
  if (o.dryRun) {
    out(`Simulação: criaria a Release ${tag} em ${target.owner}/${target.repo} com ${assetName} (${zip.length} bytes).`);
    out(`integrity: ${integrity}`);
    return result;
  }

  // 2. Autenticação e 3. Release
  const gh = await o.client();
  const base = `/repos/${target.owner}/${target.repo}`;
  const existing = await gh.request('GET', `${base}/releases/tags/${encodeURIComponent(tag)}`);
  if (existing.status === 200) throw new PublishError(`já existe uma Release para a tag ${tag}; versões publicadas não são sobrescritas`);
  if (existing.status !== 404) throw ghFail(`consultar a Release ${tag}`, existing);
  const created = await gh.request('POST', `${base}/releases`, {
    body: { tag_name: tag, target_commitish: info.head, name: `${m.id} ${m.version}`, body, draft: false, prerelease: false },
  });
  if (created.status !== 201) throw ghFail(`criar a Release ${tag}`, created);
  const uploadUrl = String(created.json.upload_url ?? '').replace(/\{.*$/, '');
  const up = await gh.request('POST', `${uploadUrl}?name=${encodeURIComponent(assetName)}`, { raw: zip, contentType: 'application/octet-stream' });
  if (up.status !== 201) throw ghFail(`enviar ${assetName} para a Release ${tag} (a Release ficou criada sem o pacote; apague-a e tente de novo)`, up);
  result.releaseUrl = String(created.json.html_url);
  result.assetUrl = String(up.json.browser_download_url);

  out(`Release ${tag} criada: ${result.releaseUrl}`);
  out(`pacote: ${result.assetUrl}`);
  out(`integrity: ${integrity}`);
  out(`No v1 não há catálogo de terceiros (D11), então não há pedido de inclusão. Para instalar:`);
  out(`  vnplugin install github:${target.owner}/${target.repo} --id ${m.id} --version ${m.version}`);
  return result;
}

function ghFail(what: string, r: { status: number; json: any }): GithubError { // eslint-disable-line @typescript-eslint/no-explicit-any
  const hint = r.status === 401 || r.status === 403 ? ' (sem permissão: o token precisa de escrita no repositório)' : '';
  return new GithubError(`GitHub recusou ao ${what}: HTTP ${r.status} ${String(r.json?.message ?? '')}${hint}`, r.status);
}

// ---------- revoke ----------

export interface RevokeOptions {
  /** Id do plugin (`vnstudio.fishing`). */
  id: string;
  version: string;
  reason: string;
  client: () => Promise<GithubClient>;
  out: (s: string) => void;
  dryRun?: boolean;
}

export interface RevokeResult {
  branch: string;
  pullRequestUrl?: string;
}

/**
 * `vnplugin revoke` no v1 (D11): vale só para plugins oficiais. Abre o pull request que marca a versão como
 * `revoked`, com motivo, em `catalog/official.json` (SDK §13.3, §13.5 passo 8).
 */
export async function revokePlugin(o: RevokeOptions): Promise<RevokeResult> {
  const reason = o.reason.trim();
  if (!reason) throw new PublishError('--reason é obrigatório e não pode ser vazio');
  if (!o.id.startsWith(`${OFFICIAL_PUBLISHER}.`)) {
    throw new PublishError(`no v1 só plugins oficiais (${OFFICIAL_PUBLISHER}.*) têm revogação pela CLI; ${o.id} não está no índice oficial (D11)`);
  }
  const { owner, repo, path, branch: baseBranch } = OFFICIAL_CATALOG_REPO;
  const base = `/repos/${owner}/${repo}`;
  const gh = await o.client();

  const file = await gh.request('GET', `${base}/contents/${path}?ref=${baseBranch}`);
  if (file.status !== 200) throw ghFail(`ler ${path}`, file);
  const original = Buffer.from(String(file.json.content ?? ''), 'base64').toString('utf8');
  let index: CatalogIndex;
  try {
    index = parseCatalog(JSON.parse(original));
  } catch (e) {
    throw new PublishError(`${path} está inválido: ${(e as Error).message}`);
  }
  const entry = index.plugins.find((x) => x.id === o.id);
  if (!entry) throw new PublishError(`${o.id} não está em ${path}`);
  const ver = entry.versions.find((v) => v.version === o.version);
  if (!ver) throw new PublishError(`${o.id} não tem a versão ${o.version} em ${path} (há: ${entry.versions.map((v) => v.version).join(', ') || 'nenhuma'})`);
  if (ver.revoked) throw new PublishError(`${o.id} ${o.version} já está revogada: ${ver.revoked.reason}`);
  ver.revoked = { reason };
  const updated = `${JSON.stringify(index, null, 2)}\n`;

  const branch = `revoke/${o.id}-${o.version}`;
  const result: RevokeResult = { branch };
  if (o.dryRun) {
    o.out(`Simulação: abriria o pull request marcando ${o.id} ${o.version} como revogada em ${path} (motivo: ${reason}).`);
    return result;
  }
  const ref = await gh.request('GET', `${base}/git/ref/heads/${baseBranch}`);
  if (ref.status !== 200) throw ghFail(`ler o branch ${baseBranch}`, ref);
  const mk = await gh.request('POST', `${base}/git/refs`, { body: { ref: `refs/heads/${branch}`, sha: ref.json.object.sha } });
  if (mk.status !== 201) throw ghFail(`criar o branch ${branch}`, mk);
  const put = await gh.request('PUT', `${base}/contents/${path}`, {
    body: { message: `Revoga ${o.id} ${o.version}`, content: Buffer.from(updated).toString('base64'), sha: file.json.sha, branch },
  });
  if (put.status !== 200 && put.status !== 201) throw ghFail(`gravar ${path} no branch ${branch}`, put);
  const pr = await gh.request('POST', `${base}/pulls`, {
    body: {
      title: `Revoga ${o.id} ${o.version}`,
      head: branch,
      base: baseBranch,
      body: `Marca ${o.id} ${o.version} como \`revoked\` em \`${path}\` (Plugin SDK §13.3).\n\n**Motivo:** ${reason}\n\nProjetos que já usam a versão falham no build (B003) até atualizar ou confirmar.`,
    },
  });
  if (pr.status !== 201) throw ghFail('abrir o pull request', pr);
  result.pullRequestUrl = String(pr.json.html_url);
  o.out(`Pull request de revogação aberto: ${result.pullRequestUrl}`);
  return result;
}

