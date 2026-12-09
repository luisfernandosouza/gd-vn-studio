import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { checkSaveKey, importSaveKeyFile } from './savekey';
import type { BuildResultJson, BuildResultPlatform } from '../../../cli/src/build/result';

export type Platform = 'windows' | 'linux' | 'macos' | 'web';
export type EditionChoice = 'standard' | 'censored' | 'both';

export type { BuildResultPlatform };

export interface BuildRequest {
  projectRoot: string;
  platforms: readonly Platform[];
  /** Pasta de saída; com `both`, o assistente chama duas vezes com subpastas. */
  outDir: string;
  edition: 'standard' | 'censored';
  /** Gera chave de saves nova mesmo com `save_key_id` (BS §8.1), depois de o autor confirmar. */
  newSaveKey: boolean;
  /** Pasta dos templates com a chave do PCK (Preferências da máquina, BS §8.4). */
  pckTemplates?: string;
}

/** O que o assistente mostra ao fim de um build (Req §7.2). */
export interface BuildOutcome {
  exitCode: number;
  /** `B0xx …` quando o build parou antes do export. */
  error?: string;
  manifest?: BuildResultJson['manifest'];
  manifestPath?: string;
  platforms: BuildResultPlatform[];
  /** Duração do build inteiro, em milissegundos. */
  durationMs: number;
}

export type TemplatesStatus = 'ready' | 'missing' | 'unknown';

/**
 * O que o assistente pede ao sistema. No app, `nativeExportIo()` roda `vnstudio build` (o mesmo motor da
 * CLI, BS §1 princípio 5); nos testes, um dublê.
 */
export interface ExportIo {
  /** `<Documentos>/VN Studio Builds/<project_id>/<versão>/` (BS §9.1) ou a pasta escolhida nas preferências da máquina. */
  defaultOutDir(projectId: string, version: string): Promise<string>;
  pickOutDir(): Promise<string | null>;
  outputExists(dir: string): Promise<boolean>;
  /** Tamanho do PNG do ícone; `null` se o arquivo não existe ou não é PNG. */
  iconSize(file: string): Promise<{ width: number; height: number } | null>;
  /** `true`/`false` se sabe dizer; `null` quando só o build descobre (ele para com B017). */
  saveKeyAvailable(projectId: string, keyId: string, projectRoot?: string): Promise<boolean | null>;
  /** Abre o diálogo de importação do `.vnkey` (BS §8.1); `true` se importou. */
  importSaveKey(projectId: string, projectRoot?: string): Promise<boolean>;
  templates(): Promise<TemplatesStatus>;
  /** Baixa e confere (hash) os templates de exportação da versão fixada do Godot. Ausente = o Studio ainda não sabe baixar. */
  installTemplates?(onProgress: (line: string) => void): Promise<void>;
  runBuild(request: BuildRequest, onLog: (line: string) => void): Promise<BuildOutcome>;
  reveal(path: string): Promise<void>;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Largura e altura de um PNG pelo cabeçalho IHDR; `null` se não for PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const OUT_DIR_KEY = 'vnstudio.export.outDir';
const saved = (): string | null => {
  try {
    return localStorage.getItem(OUT_DIR_KEY);
  } catch {
    return null;
  }
};
/** A pasta de saída é por máquina, não do projeto (BS §9.1). */
export function rememberOutDir(dir: string): void {
  try {
    localStorage.setItem(OUT_DIR_KEY, dir);
  } catch {
    // sem armazenamento: o assistente volta ao padrão na próxima vez
  }
}

interface CliRun {
  code: number;
  result_path: string;
}

const tauriExportIo: ExportIo = {
  async defaultOutDir(projectId, version) {
    const base = saved();
    return base ? `${base.replace(/[\\/]+$/, '')}/${projectId}/${version}` : invoke<string>('export_default_out_dir', { projectId, version });
  },
  async pickOutDir() {
    const picked = await open({ directory: true, multiple: false, title: 'Pasta das entregas' });
    return typeof picked === 'string' ? picked : null;
  },
  outputExists: (dir) => invoke<boolean>('export_path_exists', { path: dir }),
  async iconSize(file) {
    try {
      return pngSize(new Uint8Array(await invoke<number[]>('sheet_read_bytes', { path: file })));
    } catch {
      return null;
    }
  },
  // O cofre do sistema é lido pela CLI (`vnstudio save-key status`); se não der para saber, o build para com B017 (BS §3.1 passo 4).
  saveKeyAvailable: async (_projectId, _keyId, projectRoot) => (projectRoot ? checkSaveKey(projectRoot) : null),
  async importSaveKey(_projectId, projectRoot) {
    if (!projectRoot) return false;
    const r = await importSaveKeyFile(projectRoot);
    if (r.kind === 'error') throw new Error(r.text);
    return r.kind === 'done';
  },
  templates: async () => 'unknown',
  async runBuild(request, onLog) {
    const started = Date.now();
    const unlisten = await listen<string>('export-log', (e) => onLog(e.payload));
    try {
      const run = await invoke<CliRun>('export_run_build', { request });
      const bytes = await invoke<number[]>('sheet_read_bytes', { path: run.result_path });
      const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) as BuildResultJson;
      return {
        exitCode: json.exit_code,
        ...(json.error ? { error: json.error } : {}),
        ...(json.manifest ? { manifest: json.manifest } : {}),
        ...(json.manifest_path ? { manifestPath: json.manifest_path } : {}),
        platforms: json.platforms,
        durationMs: Date.now() - started,
      };
    } finally {
      unlisten();
    }
  },
  reveal: (path) => invoke<void>('export_reveal', { path }),
};

const browserExportIo: ExportIo = {
  defaultOutDir: async (projectId, version) => `VN Studio Builds/${projectId}/${version}`,
  pickOutDir: async () => null,
  outputExists: async () => false,
  iconSize: async () => null,
  saveKeyAvailable: async () => null,
  importSaveKey: async () => false,
  templates: async () => 'unknown',
  runBuild: async () => {
    throw new Error('Gerar o jogo só funciona no aplicativo do Studio.');
  },
  reveal: async () => undefined,
};

export const nativeExportIo = (): ExportIo => (isTauri() ? tauriExportIo : browserExportIo);
