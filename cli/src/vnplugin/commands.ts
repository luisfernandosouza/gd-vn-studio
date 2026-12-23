import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { PluginLock, PluginManifest, ProjectPlugins } from '@vnstudio/plugin-schema';
import { satisfies } from 'semver';
import { PluginCache } from '../plugins/cache.js';
import { githubTokenProvider } from '../plugins/credentials.js';
import { LOCAL_LOCK_FILE, LOCK_FILE, formatLock, readLocks } from '../plugins/dependencies.js';
import { fetchGet, type HttpGet } from '../plugins/http.js';
import { sriSha256 } from '../plugins/integrity.js';
import { machineId } from '../plugins/machine-id.js';
import { parseTrustFile, TRUST_FILE } from '../plugins/trust.js';
import { packPluginFolder, readPackageManifest } from '../plugins/pack.js';
import { Registry } from '../plugins/registry.js';
import { resolvePlugins } from '../plugins/resolver.js';
import { parseSource } from '../plugins/source.js';
import { checkPluginCode } from '../validate/plugin-code.js';
import { withBackend } from '../validate/files.js';
import { nodeBackend } from '../validate/node-backend.js';
import { formatDiagnostic, type Diagnostic, validateProject } from '../validate/validator.js';
import { findSpecs, schemasFor } from '../validate/specs-node.js';
import type { Dict } from '../validate/py.js';
import { CLI_VERSION } from '../version.js';
import { findPluginProject, pathExists, type PluginProject } from './project.js';
import { installedGodot, godotVersion, PINNED_GODOT, resolveGodot, runProcess } from './godot.js';
import { findSdkAddon, installAddon, sdkSatisfies, sdkVersion } from './sdk.js';

// ---------- validate ----------

export interface PluginValidation {
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

/**
 * `vnplugin validate` sem projeto de VN: schema do manifesto, entrypoints, nomes globais (P011), caminhos
 * `res://` (P012), APIs vetadas (W009), rótulos (W007) e plataforma do Godot (Plugin SDK §2.4, §12.2).
 */
export function validatePluginFolder(pluginDir: string, specsDir?: string): PluginValidation {
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const add = (list: Diagnostic[], severity: Diagnostic['severity']) => (code: string, where: string, detail: string) =>
    list.push({ code, severity, where, detail, message: detail });
  const err = add(errors, 'error');
  const warn = add(warnings, 'warning');
  const specs = findSpecs(specsDir);
  withBackend(nodeBackend, () => {
    const schemas = schemasFor(specs);
    let m: Dict;
    try {
      m = JSON.parse(nodeBackend.readFile(join(pluginDir, 'plugin.json'))) as Dict;
    } catch (e) {
      err('S000', 'plugin.json', `<raiz>: ${(e as Error).message}`);
      return;
    }
    for (const i of schemas.check('plugin.schema.json', m as never)) err('S000', 'plugin.json', `${i.path || '<raiz>'}: ${i.message}`);
    const id = String(m.id ?? basename(pluginDir));
    const eps = (m.entrypoints ?? {}) as Record<string, string>;
    for (const [target, rel] of Object.entries(eps)) {
      if (typeof rel !== 'string' || nodeBackend.stat(join(pluginDir, ...rel.split('/'))) !== 'file') {
        // editor/dist/ vai compilado no pacote (SDK §2.1), mas pode não estar no Git: sem ele, `validate` só avisa
        // se há editor/src/, e `package` recusa (assertPackageable)
        if (target === 'editor' && nodeBackend.stat(join(pluginDir, 'editor', 'src')) === 'dir') {
          warn('W027', `plugin.json/entrypoints/editor`, `${String(rel)} ainda não foi compilado a partir de editor/src/; compile antes de empacotar`);
        } else err('S000', `plugin.json/entrypoints/${target}`, `${String(rel)} não existe no plugin`);
      }
    }
    for (const t of (m.targets ?? []) as string[]) {
      if (!eps[t]) err('S000', 'plugin.json/entrypoints', `o alvo ${t} não tem entrypoint`);
    }
    const godot = (m.compatibility as Dict | undefined)?.godot;
    if (typeof godot === 'string' && !satisfiesSafe(PINNED_GODOT, godot)) {
      warn('W026', `${id}/plugin.json`, `compatibility.godot (${godot}) não inclui o Godot ${PINNED_GODOT} fixado pelo runtime`);
    }
    for (const a of (m.activities ?? []) as Dict[]) {
      const props = ((a.params_schema as Dict | undefined)?.properties ?? {}) as Record<string, Dict>;
      for (const [prop, ps] of Object.entries(props)) {
        if (!('title' in ps)) warn('W007', `${id}/activities/${String(a.id)}`, `parâmetro ${prop} sem 'title'`);
      }
      for (const oc of (a.outcomes ?? []) as string[]) {
        if (!((a.outcome_labels ?? {}) as Dict)[oc]) warn('W007', `${id}/activities/${String(a.id)}`, `outcome ${oc} sem rótulo em outcome_labels`);
      }
    }
    checkPluginCode(id, m, pluginDir, err, warn);
  });
  return { errors, warnings };
}

function satisfiesSafe(version: string, range: string): boolean {
  try {
    return satisfies(version, range);
  } catch {
    return true;
  }
}

export async function runValidatePlugin(p: PluginProject, args: { project?: string; json: boolean }, out: (s: string) => void): Promise<number> {
  const r = args.project ? validateProject(resolve(args.project), [p.pluginDir]) : validatePluginFolder(p.pluginDir);
  if (args.json) out(JSON.stringify(r, null, 2));
  else {
    for (const w of r.warnings) out(`AVISO [${w.code}] ${w.message}\n       ${formatDiagnostic(w)}`);
    for (const e of r.errors) out(`ERRO  [${e.code}] ${e.message}\n       ${formatDiagnostic(e)}`);
    const caps = (p.manifest as { capabilities?: { runtime?: string[]; editor?: string[] } }).capabilities;
    const asked = [...(caps?.runtime ?? []).map((c) => `runtime:${c}`), ...(caps?.editor ?? []).map((c) => `editor:${c}`)];
    out(`\nCapacidades pedidas: ${asked.join(', ') || 'nenhuma'}`);
    out(`${r.errors.length} erro(s), ${r.warnings.length} aviso(s).`);
  }
  return r.errors.length ? 1 : 0;
}

// ---------- package ----------

export interface Packaged {
  file: string;
  integrity: string;
  bytes: number;
  manifest: PluginManifest;
}

/** O pacote sai com tudo o que o manifesto declara: sem o `editor/dist/` compilado, a extensão nunca rodaria (#389). */
async function assertPackageable(p: PluginProject): Promise<void> {
  for (const [target, rel] of Object.entries((p.manifest.entrypoints ?? {}) as Record<string, string>)) {
    if (await pathExists(join(p.pluginDir, ...rel.split('/')))) continue;
    const hint = target === 'editor' ? '; compile editor/src/ antes de empacotar' : '';
    throw new Error(`o plugin.json declara ${rel} (${target}), mas o arquivo não existe${hint}`);
  }
}

/** `vnplugin package`: valida e grava `<id>-<versão>.vnplugin` reprodutível, com o `integrity` (SDK §2.2–§2.3). */
export async function packagePlugin(p: PluginProject, outDir: string): Promise<Packaged> {
  await assertPackageable(p);
  const zip = await packPluginFolder(p.pluginDir);
  const file = join(outDir, `${p.manifest.id}-${p.manifest.version}.vnplugin`);
  await mkdir(outDir, { recursive: true });
  await writeFile(file, zip);
  return { file, integrity: sriSha256(zip), bytes: zip.length, manifest: p.manifest };
}

// ---------- link ----------

/**
 * `vnplugin link <projeto>`: grava o vínculo em `.vnstudio/plugin-lock.local.json` do projeto de VN (SDK §12.3)
 * e o projeto em `.vnplugin/local.json` do plugin. `plugins.json` e `plugin-lock.json` não mudam.
 */
export async function linkPlugin(p: PluginProject, projectDir: string, home?: string): Promise<string> {
  const vn = resolve(projectDir);
  if (!(await pathExists(join(vn, 'project.json')))) throw new Error(`${vn} não é um projeto de VN (falta project.json)`);
  const file = join(vn, LOCAL_LOCK_FILE);
  const lock: PluginLock = JSON.parse((await readFile(file, 'utf8').catch(() => undefined)) ?? '{"lock_version":1,"plugins":{}}');
  lock.plugins[p.manifest.id] = {
    version: p.manifest.version,
    namespace: p.manifest.namespace,
    resolved: `path:${p.pluginDir.split(sep).join('/')}`,
    enabled: true,
    trust: 'local',
    link: true,
  } as PluginLock['plugins'][string];
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, formatLock(lock));
  // vincular é uma ação do usuário nesta máquina: vale como confirmação da pasta (SDK §4.3)
  const trustFile = join(vn, TRUST_FILE);
  const trust = parseTrustFile(await readFile(trustFile, 'utf8').catch(() => undefined));
  const entry = lock.plugins[p.manifest.id]!;
  trust.confirmed[p.manifest.id] = {
    version: entry.version,
    linked: entry.resolved,
    machine: await machineId(home),
    at: new Date().toISOString(),
  };
  await writeFile(trustFile, `${JSON.stringify(trust, null, 2)}\n`);
  const local = join(p.root, '.vnplugin', 'local.json');
  await mkdir(dirname(local), { recursive: true });
  await writeFile(local, `${JSON.stringify({ linked_project: vn }, null, 2)}\n`);
  return file;
}

// ---------- install ----------

export interface InstallOptions {
  projectDir: string;
  /** `<id>` (catálogo oficial), `github:<owner>/<repo>`, `path:<pasta ou .vnplugin>` ou um arquivo `.vnplugin`. */
  source: string;
  /** Plugin do `github:` ou de `path:` (o id só se sabe ao ler o pacote; para github é obrigatório). */
  id?: string;
  version?: string;
  http?: HttpGet;
  cache?: PluginCache;
  offline?: boolean;
}

/** Atualiza `plugin-lock.json` com o Dependency Resolver, sem mexer nas versões já travadas. */
export async function syncLock(projectDir: string, o: Pick<InstallOptions, 'http' | 'cache'> & { update?: string[] } = {}): Promise<PluginLock> {
  const plugins = JSON.parse(await readFile(join(projectDir, 'plugins.json'), 'utf8')) as ProjectPlugins;
  const previousLock = await readLocks(projectDir).then((l) => l.lock, () => undefined);
  const registry = new Registry({
    projectDir,
    http: o.http ?? fetchGet,
    cache: o.cache ?? new PluginCache(),
    githubToken: githubTokenProvider(),
  });
  const lock = await resolvePlugins({ plugins, ...(previousLock ? { previousLock } : {}), ...(o.update ? { update: o.update } : {}), registry });
  await writeFile(join(projectDir, LOCK_FILE), formatLock(lock));
  return lock;
}

/** `vnplugin install <fonte>`: acrescenta o plugin a `plugins.json` e regrava o lock (Repo §3.1). */
export async function installPlugin(o: InstallOptions): Promise<{ id: string; version: string; source: string }> {
  const projectDir = resolve(o.projectDir);
  if (!(await pathExists(join(projectDir, 'project.json')))) throw new Error(`${projectDir} não é um projeto de VN (falta project.json)`);
  let id = o.id;
  let source = o.source;

  const isFile = /\.vnplugin$/i.test(source) || (source.startsWith('path:') && /\.vnplugin$/i.test(source));
  if (isFile) {
    const file = resolve(source.replace(/^path:/, ''));
    const data = await readFile(file);
    const manifest = readPackageManifest(data);
    id = manifest.id;
    const vendorRel = join('vendor', 'plugins', basename(file));
    if (resolve(projectDir, vendorRel) !== file) {
      await mkdir(join(projectDir, 'vendor', 'plugins'), { recursive: true });
      await copyFile(file, join(projectDir, vendorRel));
    }
    source = `path:${vendorRel.split(sep).join('/')}`;
  } else if (source.startsWith('path:')) {
    const rel = source.slice(5);
    const dir = resolve(projectDir, rel);
    const found = await findPluginProject(dir);
    id = found.manifest.id;
    source = `path:${relative(projectDir, dir).split(sep).join('/')}`;
  } else if (source.startsWith('github:')) {
    parseSource(source);
    if (!id) throw new Error('com github:<owner>/<repo>, informe o plugin com --id <publisher.nome>');
  } else {
    id = source;
    source = 'catalog:official';
  }
  if (!id) throw new Error('não consegui descobrir o id do plugin');

  const file = join(projectDir, 'plugins.json');
  const cfg = JSON.parse((await readFile(file, 'utf8').catch(() => undefined)) ?? '{"plugins":{}}') as { plugins: Record<string, Dict> };
  const registry = new Registry({
    projectDir,
    http: o.http ?? fetchGet,
    cache: o.cache ?? new PluginCache(),
    githubToken: githubTokenProvider(),
  });
  const cands = await registry.candidates(id, source);
  const range = o.version ?? (cands.length ? `^${cands.map((c) => c.version).sort(cmpVersion).at(-1)!}` : '*');
  const before = cfg.plugins[id];
  cfg.plugins[id] = {
    ...(before ?? { enabled: true, grants: { capabilities: [], variables: { read: [], write: [] }, scenes: [] }, config: {} }),
    version: range,
    source,
  };
  await writeFile(file, `${JSON.stringify(cfg, null, 2)}\n`);
  let lock: PluginLock;
  try {
    lock = await syncLock(projectDir, { http: o.http ?? fetchGet, ...(o.cache ? { cache: o.cache } : {}), update: [id] });
  } catch (err) {
    // volta plugins.json: um install que falha não deixa o projeto num estado que o lock não acompanha
    if (before) cfg.plugins[id] = before;
    else delete cfg.plugins[id];
    await writeFile(file, `${JSON.stringify(cfg, null, 2)}\n`);
    throw err;
  }
  return { id, version: lock.plugins[id]!.version, source };
}

function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number(x) || 0);
  const pb = b.split(/[.-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

// ---------- doctor ----------

export interface DoctorLine {
  label: string;
  value: string;
  ok: boolean;
  hint?: string;
}

export async function doctor(root: string | undefined, fix: boolean, sdkDir?: string, godotExe?: string): Promise<DoctorLine[]> {
  const lines: DoctorLine[] = [];
  lines.push({ label: 'vnplugin', value: CLI_VERSION, ok: true });
  lines.push({ label: 'Node', value: process.version, ok: Number(process.versions.node.split('.')[0]) >= 22, hint: 'precisa do Node 22 ou mais novo' });
  let addon: string | undefined;
  try {
    addon = await findSdkAddon(sdkDir);
    lines.push({ label: 'Runtime SDK (CLI)', value: (await sdkVersion(addon)) ?? '?', ok: true });
  } catch (e) {
    lines.push({ label: 'Runtime SDK (CLI)', value: 'não encontrado', ok: false, hint: (e as Error).message });
  }
  lines.push({ label: 'Godot fixado pelo runtime', value: PINNED_GODOT, ok: true });
  const exe = await resolveGodot(godotExe);
  const gv = await godotVersion(exe);
  const installed = await installedGodot();
  lines.push(
    gv?.startsWith(PINNED_GODOT)
      ? { label: 'Godot', value: `${gv} (${exe})`, ok: true }
      : {
          label: 'Godot',
          value: gv ? `${gv} (${exe}), esperado ${PINNED_GODOT}` : installed ? 'instalado mas não roda' : 'não instalado',
          ok: false,
          hint: 'rode `vnplugin godot install`',
        },
  );
  if (root) {
    const p = await findPluginProject(root).catch(() => undefined);
    if (!p) {
      lines.push({ label: 'Projeto do plugin', value: 'não encontrado', ok: false, hint: 'rode dentro do projeto de um plugin ou use --dir' });
    } else {
      const have = await sdkVersion(join(p.root, 'addons', 'vn_runtime_sdk'));
      const range = (p.manifest as { sdk?: { runtime?: string } }).sdk?.runtime;
      const good = !!have && (!range || sdkSatisfies(have, range));
      let value = have ? `${have} (sdk.runtime ${range ?? 'qualquer'})` : 'addon ausente em addons/vn_runtime_sdk/';
      let ok = good;
      if (!good && fix && addon) {
        await installAddon(addon, p.root);
        value = `${(await sdkVersion(addon)) ?? '?'} (restaurado)`;
        ok = true;
      }
      lines.push({ label: 'Runtime SDK (projeto)', value, ok, hint: 'rode `vnplugin doctor --fix`' });
      const pin = JSON.parse((await readFile(join(p.root, '.vnplugin', 'godot.json'), 'utf8').catch(() => '{}')) as string) as { godot?: string };
      lines.push({
        label: 'Godot do projeto (.vnplugin/godot.json)',
        value: pin.godot ?? 'ausente',
        ok: pin.godot === PINNED_GODOT,
        hint: `deveria ser ${PINNED_GODOT}`,
      });
      if (fix && pin.godot !== PINNED_GODOT) {
        await mkdir(join(p.root, '.vnplugin'), { recursive: true });
        await writeFile(join(p.root, '.vnplugin', 'godot.json'), `${JSON.stringify({ godot: PINNED_GODOT }, null, 2)}\n`);
        lines[lines.length - 1] = { label: 'Godot do projeto (.vnplugin/godot.json)', value: `${PINNED_GODOT} (corrigido)`, ok: true };
      }
    }
  }
  return lines;
}

// ---------- test ----------

/** `vnplugin test`: testes de runtime com Godot headless e `--fixed-fps 60` (SDK §12.1) e, se houver, os de editor. */
export async function testPlugin(p: PluginProject, o: { godot?: string; filter?: string; editorOnly?: boolean; runtimeOnly?: boolean }): Promise<number> {
  let code = 0;
  const hasRuntime = (await pathExists(join(p.pluginDir, 'tests', 'runtime'))) && !o.editorOnly;
  if (hasRuntime) {
    if (!(await pathExists(join(p.root, 'addons', 'vn_runtime_sdk')))) {
      console.error('falta addons/vn_runtime_sdk/; rode `vnplugin doctor --fix`');
      return 1;
    }
    const exe = await resolveGodot(o.godot);
    const args = ['--headless', '--fixed-fps', '60', '--path', p.root];
    const ns = p.manifest.namespace;
    args.push('--import');
    await runProcess(exe, args, p.root, false, true);   // primeira importação do projeto (cria .godot/); ignora o código
    const run = ['--headless', '--fixed-fps', '60', '--path', p.root, '--script', 'res://addons/vn_runtime_sdk/testing/vn_plugin_test_runner.gd', '--', `res://vn_plugins/${ns}/tests/runtime`];
    if (o.filter) run.push(`--filter=${o.filter}`);
    code = await runProcess(exe, run, p.root);
  }
  const editorTests = join(p.pluginDir, 'tests', 'editor');
  if (!o.runtimeOnly && (await pathExists(editorTests)) && (await pathExists(join(p.pluginDir, 'editor', 'package.json')))) {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const c = await runProcess(npm, ['test'], join(p.pluginDir, 'editor'));
    if (c !== 0) code = c;
  }
  if (!hasRuntime && code === 0) console.log('nenhum teste de runtime (tests/runtime/) encontrado');
  return code;
}
