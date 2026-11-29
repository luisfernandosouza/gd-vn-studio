// Presets de exportação e export por plataforma (BS §7, M5-09).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readZip } from '../plugins/zip.js';
import { writeTarGz } from './archive.js';
import { exportPlatforms, readExportInfo, type ExportRunner } from './export.js';
import {
  archiveFileName,
  bundleIdentifier,
  executableNameOf,
  exportFileName,
  generateExportPresets,
  normalizePlatforms,
  windowsVersion,
} from './export-presets.js';

const input = { platforms: normalizePlatforms(undefined), executableName: 'Seaside', title: 'Seaside Story', version: '1.2.3', projectId: 'p1', company: 'Studio X' };

describe('export_presets.cfg (BS §7.1, §7.2, §7.3)', () => {
  const cfg = generateExportPresets(input);
  const section = (i: number): string => cfg.split(/^\[preset\.\d+\]$/m)[i + 1]!;

  it('um preset por plataforma, na ordem fixa', () => {
    expect([...cfg.matchAll(/^name="(\w+)"$/gm)].map((m) => m[1])).toEqual(['windows', 'linux', 'macos', 'web']);
    expect(generateExportPresets({ ...input, platforms: ['web', 'linux'] }).match(/^platform="(.*)"$/gm)).toEqual(['platform="Linux"', 'platform="Web"']);
  });
  it('opções comuns: all_resources, filtros, tokens binários comprimidos, sem criptografia', () => {
    expect(cfg.match(/^export_filter="all_resources"$/gm)).toHaveLength(4);
    expect(cfg.match(/^exclude_filter="\*\.md, \*\.txt, tests\/\*, docs\/\*, export_icons\/\*"$/gm)).toHaveLength(4);
    expect(cfg.match(/^include_filter="\*\.vnb, \*\.json"$/gm)).toHaveLength(4);
    expect(cfg.match(/^script_export_mode=2$/gm)).toHaveLength(4);
    expect(cfg.match(/^encrypt_pck=false$/gm)).toHaveLength(4);
    expect(cfg).not.toContain('script_encryption_key');
  });
  it('PCK embutido no Windows e no Linux, dentro do .app no macOS, separado na Web', () => {
    expect(section(0)).toContain('binary_format/embed_pck=true');
    expect(section(1)).toContain('binary_format/embed_pck=true');
    expect(section(2)).not.toContain('embed_pck');
    expect(section(2)).toContain('binary_format/architecture="universal"');
    expect(section(3)).not.toContain('embed_pck');
  });
  it('Web sem threads; versão e empresa no Windows; identificador do macOS', () => {
    expect(section(3)).toContain('variant/thread_support=false');
    expect(section(3)).toContain('variant/extensions_support=false');
    expect(section(0)).toContain('application/file_version="1.2.3.0"');
    expect(section(0)).toContain('application/company_name="Studio X"');
    expect(section(0)).toContain('application/product_name="Seaside Story"');
    expect(section(2)).toContain('application/bundle_identifier="com.studio-x.seaside"');
  });
  it('saída em out/<plataforma>/ ao lado do staging', () => {
    expect(cfg).toContain('export_path="../out/windows/Seaside.exe"');
    expect(cfg).toContain('export_path="../out/linux/Seaside.x86_64"');
    expect(cfg).toContain('export_path="../out/web/index.html"');
  });
  it('criptografia do PCK liga os dois campos, a chave e o template próprio (BS §8.4)', () => {
    const e = generateExportPresets({ ...input, encryptionKey: 'ab'.repeat(32), customTemplates: { linux: '/t/linux_release.x86_64' } });
    expect(e.match(/^encrypt_pck=true$/gm)).toHaveLength(4);
    expect(e.match(/^encrypt_directory=true$/gm)).toHaveLength(4);
    expect(e).toContain(`script_encryption_key="${'ab'.repeat(32)}"`);
    expect(e).toContain('custom_template/release="/t/linux_release.x86_64"');
  });
  it('recusa lista vazia e plataforma desconhecida (Android fica fora do v1)', () => {
    expect(() => generateExportPresets({ ...input, platforms: [] })).toThrow();
    expect(() => normalizePlatforms(['android'])).toThrow(/android/);
  });
});

describe('nomes (BS §7.2)', () => {
  it('arquivos de saída e de entrega', () => {
    expect(exportFileName('windows', 'G')).toBe('G.exe');
    expect(exportFileName('linux', 'G')).toBe('G.x86_64');
    expect(exportFileName('web', 'G')).toBe('index.html');
    expect(archiveFileName('linux', 'G', '1.0.0')).toBe('G-1.0.0-linux.tar.gz');
    expect(archiveFileName('web', 'G', '1.0.0', true)).toBe('G-1.0.0-web-debug.zip');
  });
  it('nome do executável, versão do Windows e identificador do macOS', () => {
    expect(executableNameOf({}, 'Praia: Verão!')).toBe('Praia Verao');
    expect(executableNameOf({ executable_name: 'meu' }, 'x')).toBe('meu');
    expect(windowsVersion('2.0.1-beta')).toBe('2.0.1.0');
    expect(bundleIdentifier(undefined, '9 Lives')).toBe('com.vnstudio.x9-lives');
  });
});

describe('tar.gz da entrega do Linux', () => {
  it('preserva o bit de execução e é reprodutível', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vn-tar-'));
    try {
      const entries = [
        { path: 'G.x86_64', data: new Uint8Array(1000).fill(7), mode: 0o755 },
        { path: 'LEIA.txt', data: new TextEncoder().encode('oi') },
      ];
      const a = writeTarGz(entries);
      expect(writeTarGz(entries.reverse())).toEqual(a);
      writeFileSync(join(dir, 'a.tar.gz'), a);
      expect(execFileSync('tar', ['tzvf', join(dir, 'a.tar.gz')]).toString()).toMatch(/-rwxr-xr-x .*G\.x86_64[\s\S]*-rw-r--r-- .*LEIA\.txt/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('exportPlatforms com Godot simulado', () => {
  let tmp: string;
  let staging: string;
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'vn-export-'));
    staging = join(tmp, 'staging');
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, 'export_presets.cfg'), generateExportPresets(input));
    writeFileSync(join(staging, 'project.godot'), 'config_version=5\n\n[application]\n\nconfig/version="1.2.3"\n');
    mkdirSync(join(staging, 'vn_runtime'));
    writeFileSync(join(staging, 'vn_runtime', 'build_config.gd'), 'const DEBUG_BUILD = false\n');
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const fake = (fail: Record<string, string> = {}): { run: ExportRunner; calls: string[][] } => {
    const calls: string[][] = [];
    const run: ExportRunner = async ({ args }) => {
      calls.push(args);
      const i = args.indexOf('--export-release');
      if (i < 0) return { code: 0, output: '' }; // --import
      const platform = args[i + 1]!;
      if (fail[platform]) return { code: 1, output: fail[platform]! };
      const file = args[i + 2]!;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `bin-${platform}`);
      if (platform === 'web') writeFileSync(join(dirname(file), 'index.pck'), 'pck');
      return { code: 0, output: 'ok' };
    };
    return { run, calls };
  };

  it('lê do staging as plataformas, o nome, a versão e o projeto', async () => {
    expect(await readExportInfo(staging)).toEqual({ platforms: ['windows', 'linux', 'macos', 'web'], executableName: 'Seaside', version: '1.2.3', debug: false, projectId: 'p1' });
  });
  it('importa uma vez, exporta cada plataforma e monta as entregas', async () => {
    const { run, calls } = fake();
    const r = await exportPlatforms({ stagingDir: staging, platforms: ['windows', 'linux', 'web'], run, assetCache: false });
    expect(calls[0]).toContain('--import');
    expect(calls.filter((c) => c.includes('--export-release'))).toHaveLength(3);
    expect(r.map((x) => [x.platform, x.ok])).toEqual([['windows', true], ['linux', true], ['web', true]]);
    const dist = join(tmp, 'out', 'dist');
    expect(readZip(readFileSync(join(dist, 'Seaside-1.2.3-windows.zip'))).map((e) => e.path)).toEqual(['Seaside.exe']);
    expect(readZip(readFileSync(join(dist, 'Seaside-1.2.3-web.zip'))).map((e) => e.path).sort()).toEqual(['index.html', 'index.pck']);
    expect(existsSync(join(dist, 'Seaside-1.2.3-linux.tar.gz'))).toBe(true);
  });
  it('falha de uma plataforma não derruba as outras (B001, B007)', async () => {
    const { run } = fake({ macos: 'ERROR: No export template found at expected path', web: 'ERROR: boom' });
    const r = await exportPlatforms({ stagingDir: staging, run, assetCache: false });
    expect(r.map((x) => [x.platform, x.ok, x.code])).toEqual([
      ['windows', true, undefined],
      ['linux', true, undefined],
      ['macos', false, 'B001'],
      ['web', false, 'B007'],
    ]);
  });
  it('import com falha interrompe o build', async () => {
    await expect(exportPlatforms({ stagingDir: staging, run: async () => ({ code: 1, output: 'x' }), assetCache: false })).rejects.toMatchObject({ stage: 'import' });
  });
});
