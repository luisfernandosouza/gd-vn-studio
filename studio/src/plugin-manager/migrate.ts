import type { PluginManifest } from '@vnstudio/plugin-schema';
import { applyPatch, withTests, type Operation } from '../document';
import { getValue } from '../document/pointer';

/** Migração declarativa da `config` (Plugin SDK §8). */
export interface ConfigMigration {
  from_major: number;
  destructive?: boolean;
  ops: Operation[];
}

const major = (version: string): number => Number(version.replace(/^[^\d]*/, '').split('.')[0]);

/** As migrações entre a MAJOR que gravou a config e a da versão nova, em ordem de MAJOR (e, na mesma, a do manifesto). */
export function pendingMigrations(manifest: PluginManifest, fromVersion: string): ConfigMigration[] {
  const from = major(fromVersion);
  const to = major(manifest.version);
  const all = (manifest.config_migrations ?? []) as unknown as ConfigMigration[];
  return all.filter((m) => m.from_major >= from && m.from_major < to).sort((a, b) => a.from_major - b.from_major);
}

/**
 * Aplica as operações à config. A config salva só tem o que o autor preencheu (os `default`s entram no runtime),
 * então `replace`, `remove`, `move` e `copy` de um campo ausente não fazem nada.
 */
export function migrateConfig(config: Record<string, unknown>, migrations: ConfigMigration[]): Record<string, unknown> {
  let current = config;
  for (const op of migrations.flatMap((m) => m.ops)) {
    const source = op.op === 'move' || op.op === 'copy' ? op.from : op.op === 'replace' || op.op === 'remove' ? op.path : undefined;
    if (source !== undefined && getValue(current, source) === undefined) continue;
    current = applyPatch(current, withTests(current, [op])).doc;
  }
  if (typeof current !== 'object' || current === null || Array.isArray(current)) throw new Error('a config deixaria de ser um objeto');
  return current;
}
