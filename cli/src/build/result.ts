/**
 * Resultado do build em JSON para o Studio (`vnstudio build --result-json <arquivo>`; M7-06, Req §7.2).
 * O manifesto (BS §9.2) só lista as entregas geradas; o assistente também precisa do que falhou em cada
 * plataforma, da duração e do log completo ("Detalhes"), então a CLI grava este arquivo à parte.
 */
import type { BuildManifest } from './manifest.js';
import type { PlatformExport } from './export.js';
import type { BuildResult } from './build.js';

export interface BuildResultPlatform {
  platform: PlatformExport['platform'];
  ok: boolean;
  /** `B001` ou `B007` quando `ok` é falso. */
  code?: string;
  message?: string;
  /** Caminho absoluto da entrega. */
  file?: string;
  bytes?: number;
  signed?: boolean;
  durationMs?: number;
  warnings: { code: string; message: string }[];
  /** Trecho do log do Godot, para "Detalhes". */
  log: string;
}

export interface BuildResultJson {
  result_version: 1;
  exit_code: number;
  /** Primeira linha de `B0xx …` quando o build parou antes do export. */
  error?: string;
  manifest?: BuildManifest;
  manifest_path?: string;
  platforms: BuildResultPlatform[];
}

export function buildResultJson(r: BuildResult): BuildResultJson {
  return {
    result_version: 1,
    exit_code: r.exitCode,
    ...(r.error ? { error: r.error } : {}),
    ...(r.manifest ? { manifest: r.manifest } : {}),
    ...(r.manifestPath ? { manifest_path: r.manifestPath } : {}),
    platforms: r.exports.map((e) => ({
      platform: e.platform,
      ok: e.ok,
      ...(e.code ? { code: e.code } : {}),
      ...(e.message ? { message: e.message } : {}),
      ...(e.archive ? { file: e.archive } : {}),
      ...(e.archiveBytes !== undefined ? { bytes: e.archiveBytes } : {}),
      ...(e.signed !== undefined ? { signed: e.signed } : {}),
      ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
      warnings: e.warnings,
      log: e.log.split('\n').slice(-60).join('\n'),
    })),
  };
}
