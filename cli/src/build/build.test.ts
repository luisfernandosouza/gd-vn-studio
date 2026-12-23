// vnstudio build (BS §3, §9, §11, §13, M5-11): manifesto validado, códigos de saída, ícones e assinatura.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProject, loadProject } from '../bundle/index.js';
import { runBuildPipeline, EXIT, type BuildOptions } from './build.js';
import type { ExportRunner } from './export.js';
import { decodePng, encodePng, makeIcns, makeIco, resizeSquare } from './icons.js';
import { manifestIssues } from './manifest.js';
import { buildResultJson } from './result.js';
import { signOutput } from './signing.js';
import { defaultTemplateDirs } from './staging.js';
import { packPluginFolder } from '../plugins/pack.js';
import { writeZip } from '../plugins/zip.js';
import { sriSha256 } from '../plugins/integrity.js';

const repo = dirname(defaultTemplateDirs().runtimeDir);
const example = join(repo, 'docs', 'specs', 'examples', 'demo-project');
const fishing = join(repo, 'docs', 'specs', 'examples', 'fishing-plugin');

let tmp: string;
let project: string;
let template: { runtimeDir: string; sdkDir: string };
const put = (path: string, text: string | Buffer = ''): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const solid = (n: number, rgba: [number, number, number, number]): Buffer => {
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) data.set(rgba, i * 4);
  return encodePng({ width: n, height: n, data });
};

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'vn-build-'));
  const runtimeDir = join(tmp, 'runtime');
  const sdkDir = join(tmp, 'sdk');
  put(join(runtimeDir, 'project.godot'), readFileSync(join(defaultTemplateDirs().runtimeDir, 'project.godot'), 'utf8'));
  put(join(runtimeDir, 'vn_runtime', 'boot.tscn'), '[gd_scene format=3]\n');
  put(join(runtimeDir, 'vn_runtime', 'presets', 'a.txt'), 'x');
  put(join(sdkDir, 'addons', 'vn_runtime_sdk', 'vn_result.gd'), 'x');
  template = { runtimeDir, sdkDir };
  // O exemplo das specs sem binários: copia o projeto e cria os assets (o ícone, um PNG de verdade).
  project = join(tmp, 'project');
  cpSync(example, project, { recursive: true });
  const compiled = compileProject(loadProject(example, { pluginDirs: [fishing] }));
  for (const a of Object.values(compiled.bundle.assets) as { path: string }[]) {
    if (a.path.startsWith('res://vn_content/assets/')) put(join(project, 'assets', a.path.slice('res://vn_content/assets/'.length)), a.path.endsWith('.png') ? solid(300, [200, 30, 30, 255]) : 'x');
  }
  const pj = JSON.parse(readFileSync(join(project, 'project.json'), 'utf8')) as { build?: Record<string, unknown> };
  pj.build = { ...pj.build, icon: pj.build?.icon ?? 'ui/icon', platforms: ['windows', 'linux', 'macos', 'web'] };
  writeFileSync(join(project, 'project.json'), JSON.stringify(pj, null, 2));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Godot simulado: import e selfcheck passam; o export grava o arquivo da plataforma. */
function fakeGodot(fail: Record<string, string> = {}): { run: ExportRunner; calls: string[][] } {
  const calls: string[][] = [];
  const run: ExportRunner = async ({ args }) => {
    calls.push(args);
    const i = args.findIndex((a) => a === '--export-release' || a === '--export-debug');
    if (i < 0) return { code: 0, output: '' };
    const platform = args[i + 1]!;
    if (fail[platform]) return { code: 1, output: fail[platform]! };
    const file = args[i + 2]!;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `bin-${platform}`);
    if (platform === 'web') writeFileSync(join(dirname(file), 'index.pck'), 'pck');
    return { code: 0, output: 'ok' };
  };
  return { run, calls };
}

const opts = (over: Partial<BuildOptions> = {}): BuildOptions => {
  const out = join(tmp, `saida-${Math.random().toString(36).slice(2)}`);
  return {
    projectDir: project, outDir: out, workDir: join(tmp, `work-${Math.random().toString(36).slice(2)}`), pluginDirs: [fishing], template,
    assetCache: false, freeBytes: () => Number.MAX_SAFE_INTEGER, env: { VNSTUDIO_SAVE_KEY: Buffer.alloc(32, 7).toString('base64') },
    now: new Date('2026-11-29T10:00:00Z'), ...over,
  };
};

describe('vnstudio build de ponta a ponta com Godot simulado', () => {
  it('gera as entregas e um manifesto que confere com o schema (aceite do M5-11)', async () => {
    const { run } = fakeGodot();
    const o = opts({ platforms: ['linux', 'web'], run });
    const r = await runBuildPipeline(o);
    expect(r.error).toBeUndefined();
    expect(r.exitCode).toBe(EXIT.ok);
    const m = JSON.parse(readFileSync(join(o.outDir!, 'build-manifest.json'), 'utf8'));
    expect(manifestIssues(m)).toEqual([]);
    expect(m.type).toBe('release');
    expect(m.outputs.map((x: { platform: string }) => x.platform)).toEqual(['linux', 'web']);
    for (const out of m.outputs) {
      expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(existsSync(join(o.outDir!, out.file))).toBe(true);
    }
    expect(m.plugins.map((p: { id: string }) => p.id)).toContain('vnstudio.fishing');
    expect(m.protection.save_key_id).toMatch(/^[0-9a-f]{8}$/);
    expect(existsSync(join(o.outDir!, 'build-report.txt'))).toBe(true);
  });

  it('release não roda o selfcheck; debug roda, ganha o sufixo -debug e força save_tamper flag', async () => {
    const rel = fakeGodot();
    await runBuildPipeline(opts({ platforms: ['linux'], run: rel.run }));
    expect(rel.calls.some((c) => c.includes('--vn-selfcheck'))).toBe(false);
    const dbg = fakeGodot();
    const o = opts({ platforms: ['linux'], run: dbg.run, debug: true });
    const r = await runBuildPipeline(o);
    expect(dbg.calls.some((c) => c.includes('--vn-selfcheck'))).toBe(true);
    // import antes da verificação, e uma vez só (BS §3 passos 6 e 7)
    expect(dbg.calls.findIndex((c) => c.includes('--import'))).toBeLessThan(dbg.calls.findIndex((c) => c.includes('--vn-selfcheck')));
    expect(dbg.calls.filter((c) => c.includes('--import'))).toHaveLength(1);
    expect(r.manifest!.type).toBe('debug');
    expect(r.manifest!.protection!.save_tamper).toBe('flag');
    expect(r.manifest!.outputs[0]!.file).toMatch(/-linux-debug\.tar\.gz$/);
  });

  it('selfcheck com falha para o build inteiro: B006, código 3', async () => {
    const r = await runBuildPipeline(opts({ platforms: ['linux'], debug: true, run: async ({ args }) => (args.includes('--vn-selfcheck') ? { code: 1, output: 'vn-selfcheck: falhou (B006)' } : { code: 0, output: '' }) }));
    expect(r.exitCode).toBe(EXIT.platform);
    expect(r.error).toContain('B006');
    expect(r.manifest).toBeUndefined();
  });

  it('falha de uma plataforma: B007 dá código 3 e as outras seguem; só B001 dá código 2', async () => {
    const a = await runBuildPipeline(opts({ platforms: ['linux', 'web'], run: fakeGodot({ web: 'ERROR: boom' }).run }));
    expect(a.exitCode).toBe(EXIT.platform);
    expect(a.manifest!.outputs.map((x) => x.platform)).toEqual(['linux']);
    expect(a.manifest!.warnings.some((w) => w.startsWith('B007'))).toBe(true);
    const b = await runBuildPipeline(opts({ platforms: ['linux', 'web'], run: fakeGodot({ web: 'No export template found' }).run }));
    expect(b.exitCode).toBe(EXIT.prerequisite);
  });

  it('resultado em JSON para o assistente do Studio: falha, duração e log por plataforma (M7-06)', async () => {
    const r = await runBuildPipeline(opts({ platforms: ['linux', 'web'], run: fakeGodot({ web: 'ERROR: boom' }).run }));
    const j = buildResultJson(r);
    expect(j.exit_code).toBe(EXIT.platform);
    expect(j.platforms.map((p) => [p.platform, p.ok])).toEqual([['linux', true], ['web', false]]);
    const [linux, web] = j.platforms;
    expect(linux!.file).toMatch(/linux\.tar\.gz$/);
    expect(linux!.bytes).toBeGreaterThan(0);
    expect(linux!.durationMs).toBeGreaterThanOrEqual(0);
    expect(web).toMatchObject({ code: 'B007', log: expect.stringContaining('boom') });
    const stopped = buildResultJson(await runBuildPipeline(opts({ freeBytes: () => 1 })));
    expect(stopped.error).toContain('B013');
    expect(stopped.platforms).toEqual([]);
  });

  it('import do Godot com falha: código 3', async () => {
    const r = await runBuildPipeline(opts({ platforms: ['linux'], run: async () => ({ code: 1, output: 'import quebrou' }) }));
    expect(r.exitCode).toBe(EXIT.platform);
  });

  it('disco cheio: B013, código 2', async () => {
    const r = await runBuildPipeline(opts({ freeBytes: () => 1 }));
    expect(r.exitCode).toBe(EXIT.prerequisite);
    expect(r.error).toContain('B013');
  });

  it('chave de saves ausente com save_key_id: B017, código 2', async () => {
    const pj = join(tmp, 'project-key');
    cpSync(project, pj, { recursive: true });
    const json = JSON.parse(readFileSync(join(pj, 'project.json'), 'utf8'));
    json.build = { ...json.build, protection: { save_key_id: 'deadbeef' } };
    writeFileSync(join(pj, 'project.json'), JSON.stringify(json));
    const r = await runBuildPipeline(opts({ projectDir: pj, platforms: ['linux'], env: {}, run: fakeGodot().run }));
    expect(r.exitCode).toBe(EXIT.prerequisite);
    expect(r.error).toContain('B017');
  });

  it('plugin só em pacote (sem --plugin): a validação e a compilação enxergam o plugin.json dele (M8-05)', async () => {
    const proj = join(tmp, 'project-pacote');
    cpSync(project, proj, { recursive: true });
    const pkg = await packPluginFolder(fishing);
    put(join(proj, 'vendor', 'plugins', 'vnstudio.fishing-1.0.0.vnplugin'), pkg);
    const lock = JSON.parse(readFileSync(join(proj, 'plugin-lock.json'), 'utf8'));
    Object.assign(lock.plugins['vnstudio.fishing'], { resolved: 'path:vendor/plugins/vnstudio.fishing-1.0.0.vnplugin', integrity: sriSha256(pkg), trust: 'local' });
    writeFileSync(join(proj, 'plugin-lock.json'), JSON.stringify(lock, null, 2));
    // plugin local sem confirmação: para antes de qualquer código rodar (SDK §4.3)
    const godot = fakeGodot();
    const blocked = await runBuildPipeline(opts({ projectDir: proj, pluginDirs: [], platforms: ['linux'], run: godot.run }));
    expect(blocked.exitCode).toBe(EXIT.prerequisite);
    expect(blocked.error).toContain('B019');
    const r = await runBuildPipeline(opts({ projectDir: proj, pluginDirs: [], platforms: ['linux'], run: fakeGodot().run, trustPlugins: true }));
    expect(r.error).toBeUndefined();
    expect(r.exitCode).toBe(EXIT.ok);
    expect(r.manifest?.plugins.find((x) => x.id === 'vnstudio.fishing')?.integrity).toBe(sriSha256(pkg));
  });

  it('pacote hostil: código 2 com mensagem, sem pilha e sem gravar fora (#417)', async () => {
    const proj = join(tmp, 'project-hostil');
    cpSync(project, proj, { recursive: true });
    const pkg = writeZip([
      { path: 'plugin.json', data: readFileSync(join(fishing, 'plugin.json')) },
      { path: '../../escapou.txt', data: Buffer.from('x') },
    ]);
    put(join(proj, 'vendor', 'plugins', 'vnstudio.fishing-1.0.0.vnplugin'), pkg);
    const lock = JSON.parse(readFileSync(join(proj, 'plugin-lock.json'), 'utf8'));
    Object.assign(lock.plugins['vnstudio.fishing'], { resolved: 'path:vendor/plugins/vnstudio.fishing-1.0.0.vnplugin', integrity: sriSha256(pkg), trust: 'local' });
    writeFileSync(join(proj, 'plugin-lock.json'), JSON.stringify(lock, null, 2));
    const r = await runBuildPipeline(opts({ projectDir: proj, pluginDirs: [], platforms: ['linux'], run: fakeGodot().run }));
    expect(r.exitCode).toBe(EXIT.prerequisite);
    expect(r.error).toMatch(/plugin vnstudio\.fishing 1\.\d+\.\d+ foi recusado: .*sai da pasta.*escapou\.txt/);
    expect(r.error).not.toContain('at guard');
    expect(existsSync(join(tmpdir(), 'escapou.txt'))).toBe(false);
    expect(existsSync(join(tmp, 'escapou.txt'))).toBe(false);
  });

  it('projeto inválido: código 1; plataforma desconhecida: código 2', async () => {
    const bad = join(tmp, 'project-bad');
    cpSync(project, bad, { recursive: true });
    writeFileSync(join(bad, 'variables.json'), '{ nao é json');
    expect((await runBuildPipeline(opts({ projectDir: bad, run: fakeGodot().run }))).exitCode).toBe(EXIT.validation);
    const worse = await runBuildPipeline(opts({ platforms: ['android' as never], run: fakeGodot().run }));
    expect(worse.exitCode).toBe(EXIT.prerequisite);
  });

  it('Windows e macOS sem perfil de assinatura: aviso B010 no manifesto, signed false', async () => {
    const r = await runBuildPipeline(opts({ platforms: ['windows', 'macos'], run: fakeGodot().run }));
    const w = r.manifest!.warnings.filter((x) => x.startsWith('B010'));
    expect(w).toHaveLength(2);
    expect(r.manifest!.outputs.every((x) => !x.signed)).toBe(true);
  });

  it('o staging recebe o .ico e o .icns e o preset aponta para eles', async () => {
    const o = opts({ platforms: ['windows', 'macos'], run: fakeGodot().run, workDir: join(tmp, 'work-icons') });
    await runBuildPipeline(o);
    const staging = join(o.workDir!, 'staging');
    expect(existsSync(join(staging, 'export_icons', 'icon.ico'))).toBe(true);
    expect(existsSync(join(staging, 'export_icons', 'icon.icns'))).toBe(true);
    const cfg = readFileSync(join(staging, 'export_presets.cfg'), 'utf8');
    expect(cfg).toContain('application/icon="res://export_icons/icon.ico"');
    expect(cfg).toContain('application/icon="res://export_icons/icon.icns"');
  });
});

describe('assinatura (BS §11)', () => {
  it('Windows chama osslsigncode com o perfil do ambiente e troca o .exe', async () => {
    const dir = join(tmp, 'sign-win');
    put(join(dir, 'G.exe'), 'orig');
    const calls: string[][] = [];
    const run: ExportRunner = async ({ command, args }) => {
      calls.push([command, ...args]);
      writeFileSync(args[args.indexOf('-out') + 1]!, 'assinado');
      return { code: 0, output: '' };
    };
    const env = { VNSTUDIO_SIGN_WINDOWS_CERT: '/c/cert.pfx', VNSTUDIO_SIGN_WINDOWS_PASSWORD: 'pw', VNSTUDIO_SIGN_WINDOWS_TIMESTAMP_URL: 'http://ts' };
    expect(await signOutput('windows', dir, 'G', 'Jogo', { env, run })).toEqual({ signed: true });
    expect(calls[0]).toEqual(expect.arrayContaining(['osslsigncode', '-pkcs12', '/c/cert.pfx', '-pass', 'pw', '-t', 'http://ts']));
    expect(readFileSync(join(dir, 'G.exe'), 'utf8')).toBe('assinado');
  });
  it('sem perfil, sem ferramenta ou fora do Mac: não assina e diz por quê', async () => {
    expect((await signOutput('windows', tmp, 'G', 'J', { env: {} })).signed).toBe(false);
    const fail = await signOutput('windows', tmp, 'G', 'J', { env: { VNSTUDIO_SIGN_WINDOWS_CERT: 'x' }, run: async () => ({ code: null, output: 'spawn osslsigncode ENOENT' }) });
    expect(fail.signed).toBe(false);
    expect(fail.message).toContain('osslsigncode');
    expect(await signOutput('macos', tmp, 'G', 'J', { env: { VNSTUDIO_SIGN_MACOS_IDENTITY: 'Dev' }, host: 'linux' })).toMatchObject({ signed: false });
    expect((await signOutput('linux', tmp, 'G', 'J', { env: {} })).signed).toBe(false);
  });
});

describe('ícones (BS §7.1)', () => {
  it('PNG vai e volta; o resize mantém a cor e o alfa', () => {
    const img = decodePng(solid(300, [10, 20, 30, 255]))!;
    expect([img.width, img.height]).toEqual([300, 300]);
    const small = resizeSquare(img, 16);
    expect([...small.data.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });
  it('decodifica RGB, paleta e filtros', () => {
    // 2x1 RGB, filtro Sub: (10,20,30) e (+1,+1,+1)
    const raw = Buffer.from([1, 10, 20, 30, 1, 1, 1]);
    const hdr = Buffer.alloc(13);
    hdr.writeUInt32BE(2, 0);
    hdr.writeUInt32BE(1, 4);
    hdr[8] = 8;
    hdr[9] = 2;
    const chunk = (t: string, d: Buffer): Buffer => {
      const b = Buffer.alloc(8 + d.length + 4);
      b.writeUInt32BE(d.length, 0);
      b.write(t, 4, 'latin1');
      d.copy(b, 8);
      return b; // CRC não é conferido pelo decodificador
    };
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    expect([...decodePng(png)!.data]).toEqual([10, 20, 30, 255, 11, 21, 31, 255]);
    expect(decodePng(Buffer.from('não é png'))).toBeUndefined();
  });
  it('.ico: cabeçalho, entradas PNG até o tamanho da origem; .icns: tipos ic07 a ic09 para 600 px', () => {
    const img = decodePng(solid(600, [1, 2, 3, 255]))!;
    const ico = makeIco(img);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(6);
    expect(ico[6 + 16 * 5]).toBe(0); // 256 px = 0
    const icns = makeIcns(img);
    expect(icns.toString('latin1', 0, 4)).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    const types = [...icns.toString('latin1').matchAll(/ic0[789]|ic10/g)].map((m) => m[0]);
    expect(types).toEqual(['ic07', 'ic08', 'ic09']);
  });
});
