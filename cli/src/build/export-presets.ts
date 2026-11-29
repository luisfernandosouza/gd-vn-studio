/**
 * Presets de exportação (Build System §7, tarefa M5-09): gera o `export_presets.cfg` do staging, um
 * preset por plataforma de `build.platforms`, e define os nomes dos arquivos de saída e de entrega
 * (§7.2). O autor nunca edita o arquivo. Puro (sem Node), como `godot-project.ts`.
 *
 * Os nomes das opções foram conferidos exportando com os templates do Godot 4.7.2 (BS §15 item 2).
 */
import type { JsonObject } from '../bundle/jcs.js';
import { gdString } from './godot-project.js';

export type Platform = 'windows' | 'linux' | 'macos' | 'web';
/** Ordem fixa do relatório e do `export_presets.cfg`. */
export const PLATFORMS: readonly Platform[] = ['windows', 'linux', 'macos', 'web'];

/**
 * `script_export_mode` do Godot 4.7.2: 0 = texto, 1 = tokens binários, 2 = tokens binários comprimidos
 * (BS §7.1 e §15 item 2).
 */
export const SCRIPT_EXPORT_MODE_COMPRESSED_TOKENS = 2;

/**
 * `include_filter` comum. O `all_resources` só leva o que o Godot importa como recurso; o bundle (`.vnb` em release,
 * `.json` em debug) e os JSON do runtime (presets de tema e de UI) são arquivos comuns e ficariam de fora, e o jogo
 * exportado pararia em G001 (conferido no Godot 4.7.2). O BS §7.1 não lista o filtro: o §7 passa a incluí-lo.
 */
export const INCLUDE_FILTER = '*.vnb, *.json';

/** Marca no cabeçalho do `export_presets.cfg` com o nome do executável. */
export const EXECUTABLE_NAME_MARK = 'vnstudio:executable_name=';
/** Marca com o `id` do projeto, para a pasta do cache de import (BS §6.3) na hora de exportar. */
export const PROJECT_ID_MARK = 'vnstudio:project_id=';

/** `exclude_filter` comum (BS §7.1). */
export const EXCLUDE_FILTER = '*.md, *.txt, tests/*, docs/*, export_icons/*';

interface PlatformInfo {
  /** Valor de `platform=` no preset (o nome que o Godot dá à plataforma). */
  godot: string;
  /** Extensão do arquivo que o export grava (BS §7.2, "Saída do export"). */
  ext: string;
  /** Arquitetura (BS §7.2). */
  arch: string;
  /** Sufixo e formato da entrega final (BS §7.2). */
  archive: 'zip' | 'tar.gz';
}

export const PLATFORM_INFO: Record<Platform, PlatformInfo> = {
  windows: { godot: 'Windows Desktop', ext: 'exe', arch: 'x86_64', archive: 'zip' },
  linux: { godot: 'Linux', ext: 'x86_64', arch: 'x86_64', archive: 'tar.gz' },
  // O Godot grava o macOS como `.zip` com o `.app` dentro (o `.app` solto só em hospedeiro macOS).
  macos: { godot: 'macOS', ext: 'zip', arch: 'universal', archive: 'zip' },
  web: { godot: 'Web', ext: 'html', arch: 'wasm32', archive: 'zip' },
};

export function isPlatform(v: unknown): v is Platform {
  return typeof v === 'string' && (PLATFORMS as readonly string[]).includes(v);
}

/** Plataformas pedidas na ordem fixa, sem repetição. Vazio ou ausente: todas as do v1. */
export function normalizePlatforms(requested: readonly unknown[] | undefined): Platform[] {
  if (!requested || requested.length === 0) return [...PLATFORMS];
  for (const p of requested) {
    if (!isPlatform(p)) throw new Error(`plataforma inválida: ${String(p)} (use ${PLATFORMS.join(', ')}; Android fica fora do v1, BS §14)`);
  }
  return PLATFORMS.filter((p) => requested.includes(p));
}

/** Nome do arquivo que o export grava, em `out/<plataforma>/` (BS §7.2). */
export function exportFileName(platform: Platform, executableName: string): string {
  // Web: `index.html` ao lado de `.js`, `.wasm` e `.pck`, pronto para itch.io (BS §7.2).
  if (platform === 'web') return 'index.html';
  return `${executableName}.${PLATFORM_INFO[platform].ext}`;
}

/** Nome da entrega final: `<nome>-<versão>-<plataforma>.zip|.tar.gz` (BS §7.2). */
export function archiveFileName(platform: Platform, executableName: string, version: string, debug = false): string {
  // Build de debug ganha o sufixo `-debug` (BS §11.1).
  return `${executableName}-${version}-${platform}${debug ? '-debug' : ''}.${PLATFORM_INFO[platform].archive}`;
}

/** Pasta do preset relativa ao projeto do staging: `out/` fica ao lado de `staging/` (BS §4.1). */
export function exportRelativePath(platform: Platform, executableName: string): string {
  return `../out/${platform}/${exportFileName(platform, executableName)}`;
}

/** Nome do executável: `build.executable_name`, ou o título sem os caracteres que o esquema recusa. */
export function executableNameOf(build: JsonObject, title: string): string {
  if (typeof build.executable_name === 'string' && build.executable_name) return build.executable_name;
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 _.-]+/g, '')
    .trim()
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 64);
  return slug || 'game';
}

/** `1.2.3` → `1.2.3.0`; só números, como o Windows exige em `file_version` (BS §7.1). */
export function windowsVersion(version: string): string {
  const nums = (/^(\d+)\.(\d+)\.(\d+)/.exec(version) ?? [])
    .slice(1, 4)
    .map(Number);
  while (nums.length < 3) nums.push(0);
  return `${nums.join('.')}.0`;
}

/** `com.<empresa>.<nome>` válido para o `Info.plist` do macOS. */
export function bundleIdentifier(company: string | undefined, executableName: string): string {
  const seg = (s: string, fallback: string): string => {
    const t = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return /^[a-z]/.test(t) ? t : t ? `x${t}` : fallback;
  };
  return `com.${seg(company ?? '', 'vnstudio')}.${seg(executableName, 'game')}`;
}

export interface ExportPresetsInput {
  platforms: readonly Platform[];
  /** `build.executable_name` ou derivado do título. */
  executableName: string;
  /** Título no `default_locale` (`application/product_name`). */
  title: string;
  /** `version` do projeto (SemVer). */
  version: string;
  /** `id` do projeto (cache de import, BS §6.3). */
  projectId?: string | undefined;
  /** `build.company`. */
  company?: string | undefined;
  /** `build.protection.encrypt_pck` com os pré-requisitos em ordem: liga as opções de criptografia (BS §8.4). */
  encryptionKey?: string | undefined;
  /** Caminhos dos templates compilados com a chave, por plataforma (`custom_template/release`). */
  customTemplates?: Partial<Record<Platform, string>> | undefined;
  /**
   * Windows: gravar versão, empresa e ícone no `.exe` (precisa do `rcedit`, que fora do Windows roda no Wine).
   * Desligado, o jogo exporta igual, só sem esses metadados.
   */
  modifyWindowsResources?: boolean | undefined;
  /** Ícones gerados no staging (`res://export_icons/icon.ico` e `.icns`, ver icons.ts); vazio: o Godot usa o do `project.godot`. */
  icons?: { windows?: string | undefined; macos?: string | undefined } | undefined;
  /** Web: o jogo roda sem threads, em qualquer hospedagem (BS §7.3); fixo no v1. */
  webThreads?: false;
}

const bool = (b: boolean): string => (b ? 'true' : 'false');

function commonRoot(i: ExportPresetsInput, index: number, platform: Platform): string[] {
  const encrypted = Boolean(i.encryptionKey);
  return [
    `[preset.${index}]`,
    '',
    `name=${gdString(platform)}`,
    `platform=${gdString(PLATFORM_INFO[platform].godot)}`,
    'runnable=true',
    'advanced_options=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    `include_filter=${gdString(INCLUDE_FILTER)}`,
    `exclude_filter=${gdString(EXCLUDE_FILTER)}`,
    `export_path=${gdString(exportRelativePath(platform, i.executableName))}`,
    'patches=PackedStringArray()',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'seed=0',
    `encrypt_pck=${bool(encrypted)}`,
    `encrypt_directory=${bool(encrypted)}`,
    ...(encrypted ? [`script_encryption_key=${gdString(i.encryptionKey!)}`] : []),
    `script_export_mode=${SCRIPT_EXPORT_MODE_COMPRESSED_TOKENS}`,
  ];
}

function templates(i: ExportPresetsInput, platform: Platform): string[] {
  // Sem criptografia, o template oficial do Godot (cache do export); com ela, o que o autor compilou (BS §8.4).
  const custom = i.encryptionKey ? (i.customTemplates?.[platform] ?? '') : '';
  return ['custom_template/debug=""', `custom_template/release=${gdString(custom)}`];
}

function options(i: ExportPresetsInput, platform: Platform): string[] {
  const common = [...templates(i, platform)];
  const company = i.company ?? '';
  switch (platform) {
    case 'windows': {
      const v = windowsVersion(i.version);
      return [
        ...common,
        'debug/export_console_wrapper=0',
        'binary_format/embed_pck=true', // PCK embutido (BS §7.2)
        'texture_format/s3tc_bptc=true',
        'texture_format/etc2_astc=false',
        `binary_format/architecture=${gdString(PLATFORM_INFO.windows.arch)}`,
        'codesign/enable=false', // a assinatura é do pós-exportação (BS §3, passo 9; B010)
        `application/modify_resources=${bool(i.modifyWindowsResources ?? false)}`,
        `application/icon=${gdString(i.icons?.windows ?? '')}`, // vazio: o Godot usa application/config/icon do project.godot (build.icon)
        'application/console_wrapper_icon=""',
        'application/icon_interpolation=4',
        `application/file_version=${gdString(v)}`,
        `application/product_version=${gdString(v)}`,
        'application/file_description=""',
        `application/company_name=${gdString(company)}`,
        `application/product_name=${gdString(i.title)}`,
        'application/copyright=""',
        'application/trademarks=""',
        'application/export_angle=0',
        'application/export_d3d12=0',
        'application/d3d12_agility_sdk_multiarch=true',
      ];
    }
    case 'linux':
      return [
        ...common,
        'debug/export_console_wrapper=0',
        'binary_format/embed_pck=true', // PCK embutido (BS §7.2)
        'texture_format/s3tc_bptc=true',
        'texture_format/etc2_astc=false',
        `binary_format/architecture=${gdString(PLATFORM_INFO.linux.arch)}`,
        'ssh_remote_deploy/enabled=false',
      ];
    case 'macos':
      return [
        ...common,
        'debug/export_console_wrapper=0',
        // O PCK fica em `Contents/Resources` do `.app` (BS §7.2); `embed_pck` só existe fora do macOS.
        `binary_format/architecture=${gdString(PLATFORM_INFO.macos.arch)}`,
        `application/icon=${gdString(i.icons?.macos ?? '')}`,
        'application/icon_interpolation=4',
        `application/bundle_identifier=${gdString(bundleIdentifier(company, i.executableName))}`,
        'application/signature=""',
        'application/app_category="Games"',
        `application/short_version=${gdString(i.version.replace(/[-+].*$/, ''))}`,
        `application/version=${gdString(i.version.replace(/[-+].*$/, ''))}`,
        'application/copyright=""',
        'application/min_macos_version_x86_64="10.12"',
        'application/min_macos_version_arm64="11.00"',
        'display/high_res=true',
        'codesign/codesign=0', // sem assinatura no export; a CLI assina no pós-exportação (BS §3, passo 9)
        'notarization/notarization=0',
        'texture_format/s3tc_bptc=true',
        'texture_format/etc2_astc=true',
        'ssh_remote_deploy/enabled=false',
      ];
    case 'web':
      return [
        ...common,
        'variant/extensions_support=false',
        'variant/thread_support=false', // BS §7.3: roda em qualquer hospedagem, sem COOP/COEP
        'vram_texture_compression/for_desktop=true',
        'vram_texture_compression/for_mobile=false',
        'html/export_icon=true',
        'html/custom_html_shell=""',
        'html/head_include=""',
        'html/canvas_resize_policy=2', // adaptável à janela (o runtime estica a cena, RT §2)
        'html/focus_canvas_on_start=true',
        'html/experimental_virtual_keyboard=false',
        'progressive_web_app/enabled=false',
      ];
  }
}

/** O `export_presets.cfg`, um preset por plataforma, na ordem fixa de {@link PLATFORMS}. */
export function generateExportPresets(i: ExportPresetsInput): string {
  const wanted = PLATFORMS.filter((p) => i.platforms.includes(p));
  if (wanted.length === 0) throw new Error('nenhuma plataforma para exportar');
  const out: string[] = [
    '; Gerado pelo Build System (Build System §7). Não edite: o build escreve este arquivo de novo.',
    // Lido de volta por `readExportInfo` para nomear a entrega (BS §7.2), inclusive quando só há Web (`index.html`).
    `; ${EXECUTABLE_NAME_MARK}${JSON.stringify(i.executableName)}`,
    ...(i.projectId ? [`; ${PROJECT_ID_MARK}${JSON.stringify(i.projectId)}`] : []),
    '',
  ];
  wanted.forEach((platform, index) => {
    out.push(...commonRoot(i, index, platform), '', `[preset.${index}.options]`, '', ...options(i, platform), '');
  });
  return out.join('\n');
}
