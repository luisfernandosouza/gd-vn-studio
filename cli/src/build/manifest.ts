/**
 * `build-manifest.json` e o relatório do build (Build System §9.2, §13; tarefa M5-11).
 * O manifesto é validado contra `build-manifest.schema.json` antes de ser gravado.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { findSpecs, schemasFor } from '../validate/specs-node.js';
import type { PreparedPlugin } from '../plugins/dependencies.js';
import { sriSha256 } from '../plugins/integrity.js';
import type { Platform } from './export-presets.js';
import type { PlatformExport } from './export.js';
import { RUNTIME_VERSION, type StageResult } from './staging.js';
import { PINNED_GODOT } from './godot-project.js';
import { CLI_VERSION } from '../version.js';

export interface BuildManifest {
  manifest_version: 1;
  build_id: string;
  project: { id: string; version: string; content_hash: string };
  created_at: string;
  type: 'release' | 'debug';
  edition: 'standard' | 'censored';
  tools: { studio: string; runtime: string; runtime_sdk: string; godot: string; godot_label: string };
  plugins: { id: string; version: string; integrity: string; embedded?: boolean }[];
  locales: string[];
  protection?: { encrypt_pck?: boolean; save_tamper?: 'ignore' | 'flag' | 'reject'; save_key_id?: string };
  outputs: { platform: Platform; file: string; bytes: number; sha256: string; signed: boolean }[];
  warnings: string[];
}

export interface ManifestInput {
  stage: StageResult;
  project: { id: string; version: string; locales: string[] };
  edition: 'standard' | 'censored';
  plugins: PreparedPlugin[];
  /** `build` do project.json: `protection.encrypt_pck` e `save_tamper`. */
  protection?: { encrypt_pck?: unknown; save_tamper?: unknown };
  exports: PlatformExport[];
  /** Avisos que não são de uma plataforma (B015 e os do staging). */
  warnings: string[];
  now: Date;
}

/** Versão do Studio que chamou o build (`VNSTUDIO_STUDIO_VERSION`); na linha de comando, a da própria CLI (BS §9.2). */
export function studioVersion(env: NodeJS.ProcessEnv = process.env): string {
  const v = env.VNSTUDIO_STUDIO_VERSION ?? '';
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v) ? v : CLI_VERSION;
}

const sha256File = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

export async function buildManifest(i: ManifestInput): Promise<BuildManifest> {
  const outputs: BuildManifest['outputs'] = [];
  const warnings = [...i.warnings];
  for (const e of i.exports) {
    if (!e.ok) {
      warnings.push(`${e.code} ${e.message}`);
      continue;
    }
    for (const w of e.warnings) warnings.push(`${w.code} ${w.message}`);
    outputs.push({ platform: e.platform, file: e.archive!.split(/[\\/]/).pop()!, bytes: e.archiveBytes!, sha256: await sha256File(e.archive!), signed: e.signed ?? false });
  }
  const tamper = i.protection?.save_tamper;
  const release = i.stage.type === 'release';
  const protection: NonNullable<BuildManifest['protection']> = {
    encrypt_pck: release && i.protection?.encrypt_pck === true,
    save_tamper: release && (tamper === 'ignore' || tamper === 'reject') ? tamper : 'flag', // debug força flag (BS §11.1)
    ...(i.stage.saveKeyId ? { save_key_id: i.stage.saveKeyId } : {}),
  };
  return {
    manifest_version: 1,
    build_id: i.stage.buildId,
    project: { id: i.project.id, version: i.project.version, content_hash: i.stage.contentHash },
    created_at: i.now.toISOString().replace(/\.\d+Z$/, 'Z'),
    type: i.stage.type,
    edition: i.edition,
    tools: { studio: studioVersion(), runtime: RUNTIME_VERSION, runtime_sdk: RUNTIME_VERSION, godot: PINNED_GODOT, godot_label: `${PINNED_GODOT}-stable` },
    plugins: i.plugins.map((p) => ({
      id: p.id,
      version: p.version,
      integrity: p.integrity ?? (p.package ? sriSha256(p.package) : ''),
      ...(p.from === 'embedded' ? { embedded: true } : {}),
    })),
    locales: i.project.locales,
    protection,
    outputs,
    warnings,
  };
}

/** Erros do manifesto contra o schema; vazio quando é válido. */
export function manifestIssues(manifest: BuildManifest): string[] {
  const schemas = schemasFor(findSpecs());
  return schemas.check('build-manifest.schema.json', manifest as never).map((x) => `${x.path || '/'}: ${x.message}`);
}

/** Relatório em texto simples (Build Reporter, Req §7.2): uma linha por plataforma, avisos e detalhes das falhas. */
export function formatReport(m: BuildManifest, exports: PlatformExport[]): string {
  const lines = [`Build ${m.build_id} (${m.type}) de ${m.project.id} ${m.project.version}`, `Godot ${m.tools.godot_label}, runtime ${m.tools.runtime}`, ''];
  for (const e of exports) {
    if (e.ok) lines.push(`OK    ${e.platform}: ${e.archive!.split(/[\\/]/).pop()} (${(e.archiveBytes! / 1048576).toFixed(1)} MB)${e.signed ? ', assinado' : ''}`);
    else lines.push(`ERRO  ${e.platform}: ${e.code} ${e.message}`);
  }
  if (m.warnings.length) lines.push('', 'Avisos:', ...m.warnings.map((w) => `  ${w}`));
  for (const e of exports.filter((x) => !x.ok)) lines.push('', `Detalhes (${e.platform}):`, e.log.split('\n').slice(-30).join('\n'));
  return lines.join('\n') + '\n';
}
