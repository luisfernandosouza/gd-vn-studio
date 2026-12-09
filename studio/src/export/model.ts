/**
 * Modelo do assistente de exportação (Req §7.1; Build System §3.1, §8, §9): o que falta em `project.json`,
 * as plataformas e o que cada uma pede, a etapa Proteção. Funções puras; a tela só as mostra.
 */
import type { LogicalDocument } from '../document';
import { t, useI18n } from '../i18n';
import type { Platform } from './io';

type Json = Record<string, unknown>;

export const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const EXECUTABLE_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/;
export const MIN_ICON = 512;

export interface PlatformInfo {
  id: Platform;
  name: string;
  /** O que o autor precisa ter (Req §7.1, tabela). */
  needs: string;
  /** O que o autor deve saber (coluna "Observação"). */
  note: string;
}

const X = (key: string, params?: Record<string, string | number>): string => t(`studio/export/${key}`, params);

const platform = (id: Platform, name: string, needs: string, note: string): PlatformInfo => ({
  id,
  name,
  get needs() {
    return X(needs);
  },
  get note() {
    return X(note);
  },
});

export const PLATFORMS: readonly PlatformInfo[] = [
  platform('windows', 'Windows', 'plat_none', 'plat_windows_note'),
  platform('linux', 'Linux', 'plat_none', 'plat_none_note'),
  platform('macos', 'macOS', 'plat_macos_needs', 'plat_macos_note'),
  platform('web', 'Web', 'plat_none', 'plat_web_note'),
];

export const platformInfo = (id: string): PlatformInfo | undefined => PLATFORMS.find((p) => p.id === id);

export interface BuildDraft {
  version: string;
  executableName: string;
  company: string;
  /** Id do asset do ícone (`build.icon`). */
  icon: string;
  platforms: Platform[];
  saveTamper: 'ignore' | 'flag' | 'reject';
  encryptPck: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Valores atuais do `project.json` que o assistente edita. */
export function draftFromProject(project: Json): BuildDraft {
  const build = (project.build ?? {}) as Json;
  const protection = (build.protection ?? {}) as Json;
  const tamper = protection.save_tamper;
  const platforms = (Array.isArray(build.platforms) ? build.platforms : []).filter((p): p is Platform => PLATFORMS.some((x) => x.id === p));
  return {
    version: str(project.version),
    executableName: str(build.executable_name) || defaultExecutableName(str(project.title)),
    company: str(build.company),
    icon: str(build.icon),
    platforms,
    saveTamper: tamper === 'ignore' || tamper === 'reject' ? tamper : 'flag',
    encryptPck: protection.encrypt_pck === true,
  };
}

/** Nome do executável derivado do título (padrão da spec: "Padrão: derivado de title"). */
export function defaultExecutableName(title: string): string {
  const cleaned = title.replace(/[^A-Za-z0-9 _.-]+/g, '').trim().replace(/^[^A-Za-z0-9]+/, '').slice(0, 64).trim();
  return cleaned || 'Jogo';
}

export interface DraftIssue {
  field: 'version' | 'executableName' | 'icon' | 'company' | 'platforms';
  message: string;
}

/** O que falta ou está errado antes de gerar (Req §7.1 passo 2). `iconSize`: `undefined` = ainda não conferido. */
export function draftIssues(d: BuildDraft, assets: Json, iconSize?: { width: number; height: number } | null): DraftIssue[] {
  const out: DraftIssue[] = [];
  if (!d.version) out.push({ field: 'version', message: X('issue_version_missing') });
  else if (!SEMVER.test(d.version)) out.push({ field: 'version', message: X('issue_version_format') });
  if (!EXECUTABLE_NAME.test(d.executableName)) {
    out.push({ field: 'executableName', message: X('issue_exe') });
  }
  if (!d.icon) out.push({ field: 'icon', message: X('issue_icon_none', { min: MIN_ICON }) });
  else if (!(d.icon in assets)) out.push({ field: 'icon', message: X('issue_icon_missing') });
  else if (iconSize === null) out.push({ field: 'icon', message: X('issue_icon_unreadable') });
  else if (iconSize && (iconSize.width !== iconSize.height || iconSize.width < MIN_ICON)) {
    out.push({ field: 'icon', message: X('issue_icon_size', { w: iconSize.width, h: iconSize.height, min: MIN_ICON }) });
  }
  if (d.platforms.length === 0) out.push({ field: 'platforms', message: X('issue_platforms') });
  return out;
}

/** Assets que podem ser o ícone: imagens de qualquer tipo, pelo caminho `.png`. */
export function iconCandidates(assets: Json): { id: string; path: string }[] {
  return Object.entries(assets)
    .map(([id, a]) => ({ id, path: str((a as Json | undefined)?.path) }))
    .filter((a) => a.path.toLowerCase().endsWith('.png'))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Arquivo do ícone no disco: os assets ficam em `assets/` do projeto. */
export function iconFile(root: string, assets: Json, id: string): string | null {
  const path = str((assets[id] as Json | undefined)?.path);
  return path ? `${root.replace(/[\\/]+$/, '')}/assets/${path}` : null;
}

/** `project.json` com o que o autor decidiu no assistente; o resto fica como está. */
export function applyDraft(project: Json, d: BuildDraft): Json {
  const build: Json = { ...((project.build ?? {}) as Json) };
  build.executable_name = d.executableName;
  build.icon = d.icon;
  if (d.company) build.company = d.company;
  else delete build.company;
  build.platforms = d.platforms;
  const protection: Json = { ...((build.protection ?? {}) as Json), save_tamper: d.saveTamper };
  if (d.encryptPck) protection.encrypt_pck = true;
  else delete protection.encrypt_pck;
  build.protection = protection;
  return { ...project, version: d.version, build };
}

/** Impressão digital da chave de saves já gravada no projeto (`build.protection.save_key_id`). */
export function saveKeyId(project: Json): string | undefined {
  const protection = (((project.build ?? {}) as Json).protection ?? {}) as Json;
  const id = protection.save_key_id;
  return typeof id === 'string' && id ? id : undefined;
}

/** Grava a impressão digital que o primeiro build de release gerou (BS §8.1). */
export function withSaveKeyId(project: Json, keyId: string): Json {
  const build: Json = { ...((project.build ?? {}) as Json) };
  build.protection = { ...((build.protection ?? {}) as Json), save_key_id: keyId };
  return { ...project, build };
}

/** O projeto tem algo com versão censurada? Só então o assistente pergunta a edição (Req §11.2). */
export function hasCensoredContent(doc: Pick<LogicalDocument, 'project' | 'assets'>): boolean {
  const filter = doc.project.content_filter as Json | undefined;
  if (filter && Object.keys(filter).length > 0) return true;
  return Object.values(doc.assets).some((a) => (a as Json | undefined)?.censored !== undefined);
}

export const SAVE_TAMPER_OPTIONS = ['flag', 'ignore', 'reject'] as const;
/** Opções de "Saves modificados" no idioma da interface. */
export const saveTamperOptions = (): (readonly [(typeof SAVE_TAMPER_OPTIONS)[number], string])[] => SAVE_TAMPER_OPTIONS.map((v) => [v, X(`tamper_${v}`)] as const);

/** Tamanho legível em MB. */
export const megabytes = (bytes: number): string => `${(bytes / 1048576).toLocaleString(useI18n.getState().locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}
