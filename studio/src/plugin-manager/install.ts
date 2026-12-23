import type { PluginLock } from '@vnstudio/plugin-schema';
import { maxSatisfying, satisfies } from 'semver';
import { applyPatch, withTests, type DocumentStore, type LogicalDocument, type Operation } from '../document';
import { tryCreateAutoPoint } from '../history/points';
import { compatibilityProblems } from '../../../cli/src/plugins/compat';
import { version as STUDIO_VERSION } from '../../package.json';
import { loadValidatorSpecs } from '../validation/specs';
import { joinPath } from '../project-manager/fs';
import { PluginInstallError } from './errors';
import type { PluginManagerIo } from './io';
import { updateLock, type LockEntry } from './lock';
import { migrateConfig, pendingMigrations, type ConfigMigration } from './migrate';
import { loadInstalledManifest } from './manage';
import {
  accessChangesFor,
  accessOperations,
  approveAll,
  buildPermissionRequest,
  configAsks,
  grantsFor,
  type Grants,
  type PermissionDecision,
  type PermissionRequest,
} from './permissions';
import { loadOfficialCatalog, prepareFromCatalog, prepareSource, type InstallSource, type PreparedPlugin } from './sources';
import { confirmTrust } from './trust';
import { pluginsChanged } from './revision';
import { addPendingMigration } from './pending-migrations';
import { lab } from '../document/label';

const ptr = (id: string): string => `/plugins/${id.replace(/~/g, '~0').replace(/\//g, '~1')}`;

export interface PlanItem {
  prepared: PreparedPlugin;
  request: PermissionRequest;
  /** Plugin já estava no projeto: é uma atualização, e o que já foi concedido continua marcado. */
  update: boolean;
  /** Decisão inicial das caixas: tudo marcado numa instalação nova; numa atualização, só o que já valia. */
  initial: PermissionDecision;
  /** Permissões que a versão nova pede e a antiga não tinha (exigem aprovação de novo, §4.1). */
  newlyAsked: string[];
  /** Quem exigiu este plugin como dependência. */
  requiredBy?: string;
  /** `config_migrations` que a atualização aplica à config salva (SDK §8). */
  migrations: ConfigMigration[];
  /** A migração apaga dados da config: `commitInstall` só segue com a confirmação do autor. */
  destructive: boolean;
  /** Versão que gravou a config, quando a atualização muda de MAJOR (§10.5). */
  migratedFrom?: string;
}

/** O diálogo único da instalação (Plugin SDK §4.1): o plugin pedido e as dependências que ele traz. */
export interface InstallPlan {
  items: PlanItem[];
  /** Aviso de plugin local, para mostrar antes de executar (Req §5). */
  warnings: string[];
}

type Decisions = Record<string, PermissionDecision>;

interface ExistingEntry {
  version?: string;
  grants?: { capabilities?: string[]; variables?: { read?: string[]; write?: string[] }; scenes?: string[] };
  config?: Record<string, unknown>;
}

const existingOf = (doc: LogicalDocument, id: string): ExistingEntry | undefined => doc.plugins[id] as ExistingEntry | undefined;

function initialDecision(req: PermissionRequest, existing: ExistingEntry | undefined): { initial: PermissionDecision; newlyAsked: string[] } {
  const all = approveAll(req);
  if (!existing) return { initial: all, newlyAsked: [] };
  const caps = new Set(existing.grants?.capabilities ?? []);
  const read = new Set(existing.grants?.variables?.read ?? []);
  const write = new Set(existing.grants?.variables?.write ?? []);
  const had = (key: string): boolean => {
    const [mode, variable] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    return (mode === 'read' ? read : write).has(variable);
  };
  const initial = { capabilities: all.capabilities.filter((c) => caps.has(c)), variables: all.variables.filter(had) };
  const newlyAsked = [...all.capabilities.filter((c) => !caps.has(c)), ...all.variables.filter((v) => !had(v))];
  return { initial, newlyAsked };
}

function toItem(prepared: PreparedPlugin, doc: LogicalDocument, lock: PluginLock, requiredBy?: string): PlanItem {
  const request = buildPermissionRequest(prepared.manifest, doc);
  const existing = existingOf(doc, prepared.id);
  const from = lock.plugins[prepared.id]?.version ?? existing?.version;
  const config = existing?.config ?? {};
  const migrations = existing && from ? pendingMigrations(prepared.manifest, from) : [];
  try {
    migrateConfig(config, migrations); // ensaio: recusa antes do diálogo a migração que não se aplica
  } catch (err) {
    throw new PluginInstallError('conflict', `O plugin ${prepared.id} ${prepared.version} não consegue converter a configuração salva: ${(err as Error).message}`, prepared.id);
  }
  const destructive = Object.keys(config).length > 0 && migrations.some((m) => m.destructive);
  const newMajor = !!existing && !!from && Number(prepared.version.split('.')[0]) > Number(from.replace(/^[^\d]*/, '').split('.')[0]);
  return { prepared, request, update: !!existing, migrations, destructive, ...(newMajor ? { migratedFrom: from!.replace(/^[^\d]*/, '') } : {}), ...initialDecision(request, existing), ...(requiredBy ? { requiredBy } : {}) };
}

/** O que a atualização não pode perder: as cenas concedidas e as variáveis concedidas pela configuração (§4.4). */
function keepGrants(grants: Grants, old: ExistingEntry, item: PlanItem, config: Record<string, unknown>, doc: LogicalDocument): Grants {
  const asked = new Set(item.request.variables.map((v) => `${v.mode}:${v.variable}`));
  for (const ask of configAsks(item.prepared.manifest, config, doc)) {
    const had = old.grants?.variables?.[ask.mode]?.includes(ask.variable);
    if (had && !asked.has(`${ask.mode}:${ask.variable}`)) grants.variables[ask.mode] = [...new Set([...grants.variables[ask.mode], ask.variable])].sort();
  }
  return { ...grants, scenes: [...(old.grants?.scenes ?? [])] };
}

/**
 * Prepara a instalação (baixa, confere o hash, lê o manifesto) e monta o diálogo único: o pedido do
 * plugin e dos que ele exige, em frases. Nada é gravado no projeto até `commitInstall`.
 */
export async function planInstall(io: PluginManagerIo, doc: LogicalDocument, lock: PluginLock, src: InstallSource, root: string): Promise<InstallPlan> {
  const main = await prepareSource(io, src);
  const items: PlanItem[] = [toItem(main, doc, lock)];
  const seen = new Set([main.id]);
  const queue: PreparedPlugin[] = [main];
  let catalog: Awaited<ReturnType<typeof loadOfficialCatalog>> | undefined;
  while (queue.length) {
    const cur = queue.shift()!;
    const deps = (cur.manifest.dependencies ?? {}) as Record<string, string>;
    for (const [dep, range] of Object.entries(deps)) {
      if (seen.has(dep)) continue;
      const have = lock.plugins[dep]?.version ?? (items.find((i) => i.prepared.id === dep)?.prepared.version);
      if (have && satisfies(have, range)) continue;
      catalog ??= await loadOfficialCatalog(io);
      const entry = catalog.plugins.find((p) => p.id === dep);
      const versions = entry ? entry.versions.filter((v) => v.state === 'published' && !v.revoked).map((v) => v.version) : [];
      if (!maxSatisfying(versions, range)) {
        throw new PluginInstallError('conflict', `O plugin ${cur.id} precisa de ${dep} ${range}, e o catálogo oficial não tem uma versão que sirva.`, dep);
      }
      const prepared = await prepareFromCatalog(io, dep, range, catalog);
      seen.add(dep);
      items.push(toItem(prepared, doc, lock, cur.id));
      queue.push(prepared);
    }
  }
  await checkPlan(io, root, lock, items.map((i) => i.prepared));
  const warnings = items.some((i) => i.prepared.trust === 'local')
    ? ['Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo.']
    : [];
  return { items, warnings };
}

/**
 * Recusa a instalação que deixaria o projeto quebrado (Plugin SDK §11.1): manifesto fora do schema, faixa de
 * versão que não serve, namespace repetido ou plugin que depende de outro numa versão que ele não aceita.
 */
async function checkPlan(io: PluginManagerIo, root: string, lock: PluginLock, incoming: PreparedPlugin[]): Promise<void> {
  const refuse = (id: string, message: string): never => {
    throw new PluginInstallError('conflict', message, id);
  };
  const { schemas } = await loadValidatorSpecs();
  const updated = new Map(incoming.map((p) => [p.id, p]));
  const versionOf = (id: string): string | undefined => updated.get(id)?.version ?? lock.plugins[id]?.version;
  for (const p of incoming) {
    const invalid = schemas.check('plugin.schema.json', p.manifest as never)[0];
    if (invalid) refuse(p.id, `O plugin ${p.id} tem um plugin.json inválido: ${invalid.path ? `${invalid.path}: ` : ''}${invalid.message}.`);
    const problem = compatibilityProblems(p.manifest, STUDIO_VERSION)[0];
    if (problem) refuse(p.id, `O plugin ${p.id} ${p.version} ${problem}.`);
    const ns = p.manifest.namespace;
    const taken =
      Object.entries(lock.plugins).find(([id, e]) => id !== p.id && !updated.has(id) && e.namespace === ns)?.[0] ??
      incoming.find((o) => o.id !== p.id && o.manifest.namespace === ns)?.id;
    if (taken) refuse(p.id, `O plugin ${p.id} usa o namespace "${ns}", que já é do plugin ${taken}.`);
    for (const [dep, range] of Object.entries((p.manifest.dependencies ?? {}) as Record<string, string>)) {
      const have = versionOf(dep);
      if (have && !satisfies(have, range)) refuse(p.id, `O plugin ${p.id} precisa de ${dep} ${range}, e o projeto ficaria com a ${have}.`);
    }
  }
  // quem já está no projeto e depende do que vai mudar
  for (const [id, entry] of Object.entries(lock.plugins)) {
    const changed = Object.keys(entry.dependencies ?? {}).filter((dep) => updated.has(dep));
    if (updated.has(id) || !changed.length) continue;
    const manifest = await loadInstalledManifest(io, root, id, entry);
    for (const dep of changed) {
      const range = (manifest?.dependencies as Record<string, string> | undefined)?.[dep];
      const next = updated.get(dep)!.version;
      if (range && !satisfies(next, range)) refuse(dep, `O plugin ${id} precisa de ${dep} ${range} e não funcionaria com a ${next}. Atualize ou remova ${id} primeiro.`);
    }
  }
}

/** Frases do que o diálogo vai mudar em `variables.json`, para a decisão dada. */
export const accessSentences = (plan: InstallPlan, decisions: Decisions): string[] => [
  ...new Set(plan.items.flatMap((i) => accessChangesFor(i.request, decisions[i.prepared.id] ?? i.initial))),
];

/**
 * Grava a instalação como UMA edição do documento (um passo de undo): a entrada em `plugins.json`, com
 * as concessões aprovadas, e o `access` das variáveis liberadas. O lock e o pacote guardado vão para o
 * disco ao lado. Depois, plugin `local` só executa quando a máquina confirma (`trust.ts`).
 */
export async function commitInstall(
  store: DocumentStore,
  io: PluginManagerIo,
  root: string,
  plan: InstallPlan,
  decisions: Decisions,
  /** Plugins cuja migração destrutiva o autor confirmou. */
  confirmed: ReadonlySet<string> = new Set(),
): Promise<void> {
  const unconfirmed = plan.items.find((i) => i.destructive && !confirmed.has(i.prepared.id));
  if (unconfirmed) {
    const id = unconfirmed.prepared.id;
    throw new PluginInstallError('conflict', `A atualização de ${id} apaga parte da configuração e precisa de confirmação.`, id);
  }
  for (const { prepared } of plan.items) {
    if (prepared.vendorPath) await io.bytes.writeBytes(joinPath(root, prepared.vendorPath), prepared.bytes);
  }
  // o ponto guarda o que está no disco: grava antes o que falta (Data Model, histórico; #395)
  await store.flush().catch(() => undefined);
  await tryCreateAutoPoint(io.fs, root, 'plugin-install');
  let doc = store.getState().doc;
  const ops: Operation[] = [];
  const push = (list: Operation[]): void => {
    const tested = withTests(doc, list);
    ops.push(...tested);
    doc = applyPatch(doc, tested).doc;
  };
  for (const item of plan.items) {
    const { prepared, request } = item;
    const decision = decisions[prepared.id] ?? item.initial;
    const old = existingOf(doc, prepared.id) as (ExistingEntry & { enabled?: boolean }) | undefined;
    const config = migrateConfig(old?.config ?? {}, item.migrations);
    const granted = grantsFor(request, decision);
    const entry = {
      version: `^${prepared.version}`,
      source: prepared.source,
      enabled: old?.enabled ?? true,
      grants: old ? keepGrants(granted, old, item, config, doc) : granted,
      config,
    };
    push([{ op: old ? 'replace' : 'add', path: ptr(prepared.id), value: entry }]);
    push(accessOperations(doc, request, decision));
  }
  const first = plan.items[0]!;
  const title = String(first.prepared.manifest.name ?? first.prepared.id);
  store.applyEdit(ops, { label: lab(first.update ? 'plugin_update' : 'plugin_install', { title }) });
  await updateLock(io.fs, root, (plugins) => {
    for (const { prepared, requiredBy } of plan.items) {
      const deps: Record<string, string> = {};
      for (const dep of Object.keys(prepared.manifest.dependencies ?? {})) {
        const v = plan.items.find((i) => i.prepared.id === dep)?.prepared.version ?? plugins[dep]?.version;
        if (v) deps[dep] = v;
      }
      const entry: LockEntry = {
        version: prepared.version,
        namespace: prepared.manifest.namespace,
        resolved: prepared.resolved,
        integrity: prepared.integrity,
        enabled: plugins[prepared.id]?.enabled ?? true,
        trust: prepared.trust,
        requested_by: requiredBy ? ['project', requiredBy] : ['project'],
        dependencies: deps,
      };
      plugins[prepared.id] = entry;
    }
  });
  // o pacote do catálogo acabou de ser conferido: registra, para o build valer mesmo sem internet
  for (const { prepared } of plan.items) {
    if (prepared.trust === 'local') continue;
    await confirmTrust(io, root, prepared.id, { version: prepared.version, resolved: prepared.resolved, integrity: prepared.integrity, trust: prepared.trust } as LockEntry);
  }
  await store.flush();
  for (const i of plan.items) if (i.migratedFrom) await addPendingMigration(io.fs, root, i.prepared.id, i.migratedFrom);
  pluginsChanged();
}
