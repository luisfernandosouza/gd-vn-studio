/**
 * Modelo do assistente de exportação (Req §7.1; Build System §3.1, §8, §9): o que falta em `project.json`,
 * as plataformas e o que cada uma pede, a etapa Proteção. Funções puras; a tela só as mostra.
 */
import type { LogicalDocument } from '../document';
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

export const PLATFORMS: readonly PlatformInfo[] = [
  {
    id: 'windows',
    name: 'Windows',
    needs: 'Nada além dos arquivos de exportação.',
    note: 'Sem assinatura, o Windows mostra “Editor desconhecido” ao abrir. O jogador pode clicar em “Mais informações” e depois em “Executar assim mesmo”. Para evitar o aviso, configure um certificado de assinatura (o Studio guarda só o nome do perfil; a senha fica no cofre do sistema).',
  },
  { id: 'linux', name: 'Linux', needs: 'Nada além dos arquivos de exportação.', note: 'Nenhuma.' },
  {
    id: 'macos',
    name: 'macOS',
    needs: 'Nada para gerar. Para assinar e notarizar, um Mac e uma conta Apple Developer.',
    note: 'Sem notarização, o jogador precisa liberar o app em Ajustes do Sistema › Privacidade e Segurança.',
  },
  { id: 'web', name: 'Web', needs: 'Nada além dos arquivos de exportação.', note: 'Acima de 100 MB o carregamento pode ser lento.' },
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
  if (!d.version) out.push({ field: 'version', message: 'Informe a versão do jogo, por exemplo 1.0.0. Ela aparece no nome do arquivo gerado.' });
  else if (!SEMVER.test(d.version)) out.push({ field: 'version', message: 'Use o formato 1.2.3 (maior.menor.correção).' });
  if (!EXECUTABLE_NAME.test(d.executableName)) {
    out.push({ field: 'executableName', message: 'Use letras, números, espaço, ponto, hífen ou sublinhado (até 64 caracteres), começando por letra ou número.' });
  }
  if (!d.icon) out.push({ field: 'icon', message: `Escolha o ícone do jogo (PNG quadrado de ${MIN_ICON}×${MIN_ICON} ou maior).` });
  else if (!(d.icon in assets)) out.push({ field: 'icon', message: 'O ícone escolhido não está nos assets do projeto.' });
  else if (iconSize === null) out.push({ field: 'icon', message: 'Não consegui ler o ícone. Ele precisa ser um arquivo PNG.' });
  else if (iconSize && (iconSize.width !== iconSize.height || iconSize.width < MIN_ICON)) {
    out.push({ field: 'icon', message: `O ícone tem ${iconSize.width}×${iconSize.height}. Use um PNG quadrado de ${MIN_ICON}×${MIN_ICON} ou maior.` });
  }
  if (d.platforms.length === 0) out.push({ field: 'platforms', message: 'Escolha pelo menos uma plataforma.' });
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

export const SAVE_TAMPER_OPTIONS = [
  ['flag', 'Avisar: o jogo carrega o save e marca que ele foi modificado (recomendado)'],
  ['ignore', 'Ignorar: carregar normalmente, sem conferir'],
  ['reject', 'Recusar: o jogo não carrega saves modificados'],
] as const;

/** Tamanho legível em MB. */
export const megabytes = (bytes: number): string => `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB`;

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}
