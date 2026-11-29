// Build Staging (BS §4, M5-06): project.godot e build_config.gd gerados, plugins e assets no staging.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProject, loadProject } from '../bundle/index.js';
import { packPluginFolder } from '../plugins/pack.js';
import type { PreparedPlugin } from '../plugins/dependencies.js';
import { decodeVnb } from '../bundle/vnb.js';
import { generateBuildConfig } from './build-config.js';
import { memoryVault } from './vault.js';
import { saveKeyFingerprint } from './protection.js';
import { gdColor, gdString, generateProjectGodot, templateSection } from './godot-project.js';
import { checkEngineConstraints, defaultTemplateDirs, makeBuildId, stageBuild } from './staging.js';

const repo = join(dirname(defaultTemplateDirs().runtimeDir));
const example = join(repo, 'docs', 'specs', 'examples', 'demo-project');
const fishing = join(repo, 'docs', 'specs', 'examples', 'fishing-plugin');

let tmp: string;
let template: { runtimeDir: string; sdkDir: string };

function put(path: string, text = ''): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'vn-staging-'));
  // Template mínimo: o project.godot de verdade (seções [input] e [rendering]) e uma árvore pequena.
  const runtimeDir = join(tmp, 'runtime');
  const sdkDir = join(tmp, 'sdk');
  put(join(runtimeDir, 'project.godot'), readFileSync(join(defaultTemplateDirs().runtimeDir, 'project.godot'), 'utf8'));
  put(join(runtimeDir, 'vn_runtime', 'boot.tscn'), '[gd_scene format=3]\n');
  put(join(runtimeDir, 'vn_runtime', 'presets', 'fonts', 'NotoSans-Regular.ttf'), 'x');
  put(join(runtimeDir, 'vn_runtime', 'README.md'), 'não entra');
  put(join(runtimeDir, 'tests', 'a.gd'), 'não entra');
  put(join(sdkDir, 'addons', 'vn_runtime_sdk', 'vn_result.gd'), 'x');
  template = { runtimeDir, sdkDir };
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('project.godot gerado (BS §4.3)', () => {
  const tpl = readFileSync(join(defaultTemplateDirs().runtimeDir, 'project.godot'), 'utf8');
  const base = { project: { version: '0.1.0', settings: { resolution: [1280, 720] } }, title: 'Seaside "Story"', template: tpl };

  it('põe nome, versão, cena principal, resolução e esticamento do projeto', () => {
    const g = generateProjectGodot(base);
    expect(g).toContain('config/name="Seaside \\"Story\\""');
    expect(g).toContain('config/version="0.1.0"');
    expect(g).toContain('run/main_scene="res://vn_runtime/boot.tscn"');
    expect(g).toContain('window/size/viewport_width=1280');
    expect(g).toContain('window/size/viewport_height=720');
    expect(g).toContain('window/stretch/mode="canvas_items"');
    expect(g).toContain('window/stretch/aspect="expand"');
    expect(g).toContain('locale/translations=PackedStringArray()');
    expect(g).toContain('default_texture_filter=1');
    expect(g).not.toContain('[autoload]');
  });
  it('traz as ações vn_* do template', () => {
    const g = generateProjectGodot(base);
    for (const a of ['vn_advance', 'vn_cancel', 'vn_quick_load']) expect(g).toContain(`${a}={`);
  });
  it('splash ausente: só a cor de fundo, sem a logo do Godot; com splash e ícone: os caminhos', () => {
    expect(generateProjectGodot(base)).toContain('boot_splash/show_image=false');
    const g = generateProjectGodot({ ...base, splashPath: 'res://vn_content/assets/ui/s.png', iconPath: 'res://vn_content/assets/ui/i.png' });
    expect(g).toContain('boot_splash/image="res://vn_content/assets/ui/s.png"');
    expect(g).toContain('config/icon="res://vn_content/assets/ui/i.png"');
    expect(g).not.toContain('show_image=false');
  });
  it('recusa resolução inválida e template sem [input]', () => {
    expect(() => generateProjectGodot({ ...base, project: { settings: { resolution: [0, 720] } } })).toThrow(/resolution/);
    expect(() => generateProjectGodot({ ...base, template: '[rendering]\nx=1\n' })).toThrow(/\[input\]/);
  });
  it('auxiliares', () => {
    expect(gdString('a\\b"c\nd')).toBe('"a\\\\b\\"c\\nd"');
    expect(gdColor('#ff000080')).toBe('Color(1, 0, 0, 0.502)');
    expect(templateSection('[a]\nx=1\n\n[b]\ny=2\n', 'a')).toBe('x=1');
  });
});

describe('build_config.gd (BS §4.4)', () => {
  it('gera as constantes que o VNBuildConfig lê', () => {
    const t = generateBuildConfig({
      buildId: 'id',
      contentHash: 'sha256-x',
      contentHashes: { 'narrative.vnb': 'sha256-a', 'locales/en.vnb': 'sha256-b' },
      runtimeVersion: '1.0.0',
      debug: true,
      saveTamperPolicy: 'flag',
    });
    for (const k of ['BUILD_ID', 'CONTENT_HASH', 'CONTENT_HASHES', 'RUNTIME_VERSION', 'DEBUG_BUILD', 'CONTENT_KEY', 'SAVE_KEY', 'SAVE_TAMPER_POLICY'])
      expect(t).toContain(`const ${k} =`);
    expect(t.indexOf('"locales/en.vnb"')).toBeLessThan(t.indexOf('"narrative.vnb"')); // ordem estável
  });
});

describe('B014 e build_id', () => {
  it('runtime e Godot fora da faixa do projeto dão B014', () => {
    const p = { runtime: { min_version: '1.0.0', godot: '>=4.7.0 <5.0.0' } };
    expect(() => checkEngineConstraints(p, '1.0.0', '4.7.2')).not.toThrow();
    expect(() => checkEngineConstraints(p, '0.9.0', '4.7.2')).toThrow(/B014/);
    expect(() => checkEngineConstraints(p, '1.0.0', '5.0.0')).toThrow(/B014/);
  });
  it('build_id = data UTC + 8 hex do hash do bundle', () => {
    const hash = `sha256-${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`;
    expect(makeBuildId(new Date('2026-11-13T22:15:00Z'), hash)).toBe('20261113-221500-30313233');
  });
});

describe('stageBuild com o exemplo das specs e o plugin fishing', () => {
  async function stage(extra: Partial<Parameters<typeof stageBuild>[0]> = {}) {
    const dir = join(tmp, `out-${Math.random().toString(36).slice(2)}`);
    // O exemplo das specs não traz os binários dos assets: aponta para uma cópia com arquivos vazios.
    const project = join(tmp, 'project');
    if (!existsSync(project)) {
      const compiledForAssets = compileProject(loadProject(example, { pluginDirs: [fishing] }));
      for (const a of Object.values(compiledForAssets.bundle.assets) as { path: string }[])
        if (a.path.startsWith('res://vn_content/assets/')) put(join(project, 'assets', a.path.slice('res://vn_content/assets/'.length)), 'x');
      put(join(project, 'project.json'), readFileSync(join(example, 'project.json'), 'utf8'));
    }
    const compiled = compileProject(loadProject(example, { pluginDirs: [fishing] }));
    const plugin: PreparedPlugin = {
      id: 'vnstudio.fishing',
      version: '1.0.0',
      namespace: 'fishing',
      trust: 'official',
      from: 'embedded',
      folder: fishing,
      package: await packPluginFolder(fishing),
    };
    const r = await stageBuild({ projectDir: project, compiled, plugins: [plugin], stagingDir: dir, canConvert: false, now: new Date('2026-11-24T10:00:00Z'), ...template, ...extra });
    return { r, dir, compiled };
  }

  it('monta a estrutura do BS §4.2', async () => {
    const { r, dir, compiled } = await stage();
    expect(r.buildId).toMatch(/^20261124-100000-[0-9a-f]{8}$/);
    for (const f of [
      'project.godot',
      'addons/vn_runtime_sdk/vn_result.gd',
      'vn_runtime/boot.tscn',
      'vn_runtime/build_config.gd',
      'vn_content/bundle.json',
      'vn_content/plugins.json',
      'vn_content/licenses.json',
      'vn_content/build.json',
      'vn_content/locales/en.json',
      'vn_plugins/fishing/plugin.json',
      'vn_plugins/fishing/runtime/src/fishing_plugin.gd',
    ])
      expect(existsSync(join(dir, f)), f).toBe(true);
    // template: nada de testes nem .md; plugin: nada de editor/, tests/, README, CHANGELOG
    for (const f of ['vn_runtime/README.md', 'tests', 'vn_plugins/fishing/editor', 'vn_plugins/fishing/tests', 'vn_plugins/fishing/README.md', 'vn_plugins/fishing/CHANGELOG.md'])
      expect(existsSync(join(dir, f)), f).toBe(false);
    // BS §7: o staging traz o export_presets.cfg, um preset por plataforma de build.platforms (ou as quatro do v1).
    expect(readFileSync(join(dir, 'export_presets.cfg'), 'utf8').match(/^name="(\w+)"$/gm)?.length).toBeGreaterThan(0);
    const bundle = JSON.parse(readFileSync(join(dir, 'vn_content', 'bundle.json'), 'utf8'));
    // O bundle do jogo é o podado (BS §6.1): o hash é refeito e o asset sem uso fica de fora.
    expect(bundle.content_hash).toBe(r.contentHash);
    expect(bundle.content_hash).not.toBe(compiled.bundle.content_hash);
    expect(bundle.assets['bg/train_evening_safe']).toBeUndefined();
    expect(r.unusedAssets).toContain('bg/train_evening_safe');
    expect(r.warnings.some((w) => w.startsWith('B008 asset bg/train_evening_safe'))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'vn_content', 'build.json'), 'utf8')).build_id).toBe(r.buildId);
    expect(readFileSync(join(dir, 'vn_runtime', 'build_config.gd'), 'utf8')).toContain(`CONTENT_HASH = "${r.contentHash}"`);
  });

  it('copia só os assets do jogo, na mesma árvore', async () => {
    const { dir } = await stage();
    const bundle = JSON.parse(readFileSync(join(dir, 'vn_content', 'bundle.json'), 'utf8'));
    for (const a of Object.values(bundle.assets) as { path: string }[])
      if (a.path.startsWith('res://vn_content/assets/')) expect(existsSync(join(dir, 'vn_content', 'assets', a.path.slice(24))), a.path).toBe(true);
    expect(existsSync(join(dir, 'vn_content', 'assets', 'backgrounds', 'noraneko', 'train_evening_safe.png'))).toBe(false);
  });

  it('é determinístico e refaz a pasta do zero', async () => {
    const a = await stage({ stagingDir: join(tmp, 'same') });
    put(join(tmp, 'same', 'velho.txt'), 'x');
    const b = await stage({ stagingDir: join(tmp, 'same') });
    expect(b.r.buildId).toBe(a.r.buildId);
    expect(existsSync(join(tmp, 'same', 'velho.txt'))).toBe(false);
  });


  it('asset ausente é B005 e template sem presets é recusado', async () => {
    const empty = join(tmp, 'noassets');
    put(join(empty, 'project.json'), readFileSync(join(example, 'project.json'), 'utf8'));
    await expect(stage({ projectDir: empty })).rejects.toThrow(/B005/);
    const bad = join(tmp, 'badtpl');
    put(join(bad, 'project.godot'), '[input]\n');
    put(join(bad, 'vn_runtime', 'boot.tscn'), '');
    await expect(stage({ runtimeDir: bad })).rejects.toThrow(/incompleto/);
  });

  describe('release (BS §8, M5-10)', () => {
    const projectId = JSON.parse(readFileSync(join(example, 'project.json'), 'utf8')).id as string;
    const account = `${projectId}/save-key`;
    const keyB64 = Buffer.alloc(32, 7).toString('base64');
    const keyId = saveKeyFingerprint(Buffer.alloc(32, 7));

    async function release(protection: Record<string, unknown>, extra: Partial<Parameters<typeof stageBuild>[0]> = {}) {
      await stage(); // garante tmp/project
      const dir = join(tmp, `proj-${Math.random().toString(36).slice(2)}`);
      cpSync(join(tmp, 'project'), dir, { recursive: true });
      const pj = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'));
      pj.build = { ...(pj.build ?? {}), protection };
      writeFileSync(join(dir, 'project.json'), JSON.stringify(pj));
      return stage({ type: 'release', projectDir: dir, env: {}, ...extra });
    }
    const cfg = (dir: string) => readFileSync(join(dir, 'vn_runtime', 'build_config.gd'), 'utf8');

    it('grava só .vnb cifrados e leva a SAVE_KEY do projeto', async () => {
      const vault = memoryVault({ [account]: keyB64 });
      const { r, dir } = await release({ save_key_id: keyId, save_tamper: 'reject' }, { vault });
      expect(r.type).toBe('release');
      expect(r.saveKeyId).toBe(keyId);
      expect(r.updateSaveKeyId).toBe(false);
      expect(existsSync(join(dir, 'vn_content', 'narrative.vnb'))).toBe(true);
      expect(existsSync(join(dir, 'vn_content', 'bundle.json'))).toBe(false);
      const c = cfg(dir);
      expect(c).toContain('const DEBUG_BUILD = false');
      expect(c).toContain(`const SAVE_KEY = "${keyB64}"`);
      expect(c).toContain('const SAVE_TAMPER_POLICY = "reject"');
      const contentKey = /const CONTENT_KEY = "([^"]+)"/.exec(c)![1]!;
      const raw = readFileSync(join(dir, 'vn_content', 'narrative.vnb'));
      expect(() => decodeVnb(raw, null)).toThrow();
      const dec = decodeVnb(raw, new Uint8Array(Buffer.from(contentKey, 'base64')), r.contentHashes['narrative.vnb']);
      expect(JSON.parse(Buffer.from(dec.json).toString('utf8')).content_hash).toBe(r.contentHash);
    });

    it('B017 sem a chave ou com outra impressão digital, antes de tocar no disco', async () => {
      const out = join(tmp, 'b017');
      await expect(release({ save_key_id: keyId }, { vault: memoryVault(), stagingDir: out })).rejects.toThrow(/B017/);
      expect(existsSync(out)).toBe(false);
      const other = memoryVault({ [account]: Buffer.alloc(32, 9).toString('base64') });
      await expect(release({ save_key_id: keyId }, { vault: other })).rejects.toThrow(/B017/);
    });

    it('VNSTUDIO_SAVE_KEY vale no lugar do cofre, e --new-save-key troca a chave', async () => {
      const a = await release({ save_key_id: keyId }, { vault: memoryVault(), env: { VNSTUDIO_SAVE_KEY: keyB64 } });
      expect(cfg(a.dir)).toContain(`const SAVE_KEY = "${keyB64}"`);
      const vault = memoryVault();
      const b = await release({ save_key_id: keyId }, { vault, newSaveKey: true });
      expect(b.r.updateSaveKeyId).toBe(true);
      expect(b.r.saveKeyId).not.toBe(keyId);
      expect(vault.entries[account]).toBeTruthy();
    });

    it('sem save_key_id gera a chave, guarda no cofre e pede para gravar o id', async () => {
      const vault = memoryVault();
      const { r, dir } = await release({}, { vault });
      expect(r.updateSaveKeyId).toBe(true);
      expect(saveKeyFingerprint(Buffer.from(vault.entries[account]!, 'base64'))).toBe(r.saveKeyId);
      expect(cfg(dir)).toContain(`const SAVE_KEY = "${vault.entries[account]}"`);
    });

    it('debug nunca leva a SAVE_KEY nem cifra', async () => {
      const { dir } = await stage({ env: { VNSTUDIO_SAVE_KEY: keyB64 }, vault: memoryVault({ [account]: keyB64 }) });
      expect(cfg(dir)).toContain('const SAVE_KEY = ""');
      expect(cfg(dir)).toContain('const CONTENT_KEY = ""');
      expect(cfg(dir)).not.toContain(keyB64);
    });

    it('encrypt_pck sem templates ou sem chave é B012', async () => {
      const vault = memoryVault({ [account]: keyB64 });
      await expect(release({ encrypt_pck: true }, { vault })).rejects.toThrow(/B012/);
      await expect(release({ encrypt_pck: true }, { vault, pckTemplatesDir: tmp })).rejects.toThrow(/B012.*chave/);
      const ok = await release({ encrypt_pck: true }, { vault, pckTemplatesDir: tmp, env: { VNSTUDIO_PCK_KEY: 'ab'.repeat(32) } });
      expect(ok.r.pck?.key).toBe('ab'.repeat(32));
    });
  });
});
