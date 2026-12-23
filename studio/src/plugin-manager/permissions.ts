import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { LogicalDocument, Operation } from '../document';
import { t } from '../i18n';

/**
 * Pedido de permissões em linguagem simples (Plugin SDK §4.1, Req §5): uma caixa por item e, no mesmo
 * diálogo, o ajuste do `access` das variáveis. Permissão efetiva = pedido ∩ concessão ∩ aceite.
 */

/** Capacidades com frase própria (SDK §4.2): `<lado>:<nome>`. A frase está no catálogo, em `studio/plugins/cap_<lado>_<nome>`. */
const KNOWN = new Set([
  'runtime:variables.read', 'runtime:variables.write', 'runtime:transactions', 'runtime:events.emit', 'runtime:events.subscribe',
  'runtime:characters.read', 'runtime:scenes.request', 'runtime:save.data', 'runtime:profile.data', 'runtime:assets.read',
  'runtime:audio.play', 'runtime:ui.overlay', 'runtime:input.capture',
  'editor:panels', 'editor:commands', 'editor:node_inspector', 'editor:project.read', 'editor:project.write',
  'editor:assets.read', 'editor:assets.write', 'editor:notifications', 'editor:preview', 'editor:network',
]);

export const capabilityPhrase = (qualified: string): string => {
  const [side, name] = qualified.split(':') as [string, string];
  return KNOWN.has(qualified) ? t(`studio/plugins/cap_${side}_${name.replace(/\./g, '_')}`) : t('studio/plugins/cap_use', { name });
};

export type AccessMode = 'read' | 'write';

export interface VariableAsk {
  /** Id completo, `global.player_money`. */
  variable: string;
  name: string;
  mode: AccessMode;
  /** A variável existe e aceita o ajuste. Se não, o item aparece, mas não dá para conceder. */
  found: boolean;
  /** Frase do ajuste de `access`, quando a concessão exige um (ex.: "Dinheiro passará a aceitar alterações de plugins"). */
  accessChange?: string;
}

export interface PermissionRequest {
  pluginName: string;
  capabilities: { capability: string; phrase: string }[];
  variables: VariableAsk[];
  /** Pedidos `$config.<campo>`: valem quando o autor escolher a variável na configuração (SDK §4.4). */
  deferred: string[];
}

export interface PermissionDecision {
  /** Capacidades aprovadas (`runtime:audio.play`). */
  capabilities: string[];
  /** Pedidos de variável aprovados, no formato `read:global.dinheiro`. */
  variables: string[];
}

const hasWildcard = (p: string): boolean => p.includes('*');
const patternRegex = (p: string): RegExp => new RegExp(`^${p.split('.').map((s) => (s === '*' ? '[^.]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('\\.')}$`);

interface VarDef {
  key: string;
  name?: unknown;
  access?: { plugins_read?: string; plugins_write?: string };
}

/** Variáveis do projeto que aceitam `access`: as globais e os modelos de personagem. */
function projectVariables(doc: LogicalDocument): { id: string; def: VarDef; pointer: string }[] {
  const out: { id: string; def: VarDef; pointer: string }[] = [];
  const global = (doc.variables.global as VarDef[] | undefined) ?? [];
  global.forEach((def, i) => out.push({ id: `global.${def.key}`, def, pointer: `/variables/global/${i}` }));
  const chars = Object.values(doc.characters).map((c) => String((c as { key?: unknown }).key ?? ''));
  const templates = (doc.variables.character as VarDef[] | undefined) ?? [];
  templates.forEach((def, i) => {
    for (const ck of chars) out.push({ id: `character.${ck}.${def.key}`, def, pointer: `/variables/character/${i}` });
  });
  return out;
}

const displayName = (def: VarDef): string => (typeof def.name === 'string' && def.name ? def.name : def.key);

/** O pedido de uma variável do projeto, com a frase do ajuste de `access` que a concessão exigiria. */
function askOf(m: { id: string; def: VarDef }, mode: AccessMode): VariableAsk {
  const name = displayName(m.def);
  const access = m.def.access ?? {};
  const accessChange =
    mode === 'write'
      ? access.plugins_write === 'granted'
        ? undefined
        : t('studio/plugins/access_write', { name })
      : (access.plugins_read ?? 'none') === 'none'
        ? t('studio/plugins/access_read', { name })
        : undefined;
  return { variable: m.id, name, mode, found: true, ...(accessChange ? { accessChange } : {}) };
}

/** Monta o pedido do plugin como frases (§4.1). O que o `access` atual da variável não permite vira um ajuste. */
export function buildPermissionRequest(manifest: PluginManifest, doc: LogicalDocument): PermissionRequest {
  const caps = manifest.capabilities as { runtime?: string[]; editor?: string[] } | undefined;
  const capabilities = [
    ...(caps?.runtime ?? []).map((c) => `runtime:${c}`),
    ...(caps?.editor ?? []).map((c) => `editor:${c}`),
  ].map((capability) => ({ capability, phrase: capabilityPhrase(capability) }));

  const vars = projectVariables(doc);
  const variables: VariableAsk[] = [];
  const deferred: string[] = [];
  const perms = manifest.variable_permissions as { read?: string[]; write?: string[] } | undefined;
  for (const mode of ['read', 'write'] as const) {
    for (const pattern of perms?.[mode] ?? []) {
      if (pattern.startsWith('$config.')) {
        deferred.push(pattern);
        continue;
      }
      if (pattern.startsWith(`plugin.`)) continue; // variáveis de outro plugin: só leitura, sem ajuste de access
      const matches = hasWildcard(pattern) ? vars.filter((v) => patternRegex(pattern).test(v.id)) : vars.filter((v) => v.id === pattern);
      if (matches.length === 0) {
        variables.push({ variable: pattern, name: pattern, mode, found: false });
        continue;
      }
      for (const m of matches) variables.push(askOf(m, mode));
    }
  }
  return { pluginName: typeof manifest.name === 'string' ? manifest.name : manifest.id, capabilities, variables, deferred };
}

export const variableKey = (a: Pick<VariableAsk, 'mode' | 'variable'>): string => `${a.mode}:${a.variable}`;

/** Decisão que aprova tudo o que dá para conceder (o estado inicial das caixas do diálogo). */
export function approveAll(req: PermissionRequest): PermissionDecision {
  return { capabilities: req.capabilities.map((c) => c.capability), variables: req.variables.filter((v) => v.found).map(variableKey) };
}

/** Frases do que vai mudar nas variáveis do projeto, só das aprovadas (para o mesmo diálogo). */
export function accessChangesFor(req: PermissionRequest, decision: PermissionDecision): string[] {
  const approved = new Set(decision.variables);
  return [...new Set(req.variables.filter((v) => v.accessChange && approved.has(variableKey(v))).map((v) => v.accessChange!))];
}

export interface Grants {
  capabilities: string[];
  variables: { read: string[]; write: string[] };
  scenes: string[];
}

/** O `grants` de `plugins.json` para a decisão (SDK §4.1). Nada além do que foi pedido. */
export function grantsFor(req: PermissionRequest, decision: PermissionDecision): Grants {
  const asked = new Set(req.capabilities.map((c) => c.capability));
  const approved = new Set(decision.variables);
  const pick = (mode: AccessMode): string[] =>
    [...new Set(req.variables.filter((v) => v.found && v.mode === mode && approved.has(variableKey(v))).map((v) => v.variable))].sort();
  return {
    capabilities: decision.capabilities.filter((c) => asked.has(c)),
    variables: { read: pick('read'), write: pick('write') },
    scenes: [],
  };
}

/**
 * Operações que ajustam o `access` das variáveis aprovadas em `variables.json` (§4.1), para o autor
 * não precisar visitar o Variable Manager. Só sobe o acesso: nunca fecha o que o autor já abriu.
 */
export function accessOperations(doc: LogicalDocument, req: PermissionRequest, decision: PermissionDecision): Operation[] {
  const approved = new Set(decision.variables);
  const byId = new Map(projectVariables(doc).map((v) => [v.id, v]));
  const wanted = new Map<string, { pointer: string; access: Record<string, string> }>();
  for (const ask of req.variables) {
    if (!ask.found || !approved.has(variableKey(ask))) continue;
    const v = byId.get(ask.variable);
    if (!v) continue;
    const entry = wanted.get(v.pointer) ?? { pointer: v.pointer, access: { ...(v.def.access ?? {}) } as Record<string, string> };
    if (ask.mode === 'write') entry.access.plugins_write = 'granted';
    else if ((entry.access.plugins_read ?? 'none') === 'none') entry.access.plugins_read = 'granted';
    wanted.set(v.pointer, entry);
  }
  const ops: Operation[] = [];
  for (const { pointer, access } of wanted.values()) {
    const def = pointer.split('/').reduce<unknown>((o, k) => (k === '' ? o : (o as Record<string, unknown>)[k]), doc) as VarDef;
    ops.push({ op: def.access ? 'replace' : 'add', path: `${pointer}/access`, value: access });
  }
  return ops;
}

/** Campos do `config_schema` que `variable_permissions` cita como `$config.<campo>`, com o modo de cada um (SDK §4.4). */
export function configLinks(manifest: PluginManifest): Map<string, Set<AccessMode>> {
  const out = new Map<string, Set<AccessMode>>();
  const perms = manifest.variable_permissions as { read?: string[]; write?: string[] } | undefined;
  for (const mode of ['read', 'write'] as const) {
    for (const pattern of perms?.[mode] ?? []) {
      if (!pattern.startsWith('$config.')) continue;
      const field = pattern.slice('$config.'.length);
      out.set(field, (out.get(field) ?? new Set()).add(mode));
    }
  }
  return out;
}

/** Os pedidos que a `config` escolhida resolve: `$config.currency_variable` + `global.player_money` vira "escrever global.player_money". */
export function configAsks(manifest: PluginManifest, config: Record<string, unknown> | undefined, doc: LogicalDocument): VariableAsk[] {
  const byId = new Map(projectVariables(doc).map((v) => [v.id, v]));
  const asks: VariableAsk[] = [];
  for (const [field, modes] of configLinks(manifest)) {
    const chosen = config?.[field];
    if (typeof chosen !== 'string' || chosen === '') continue;
    for (const mode of modes) {
      const v = byId.get(chosen);
      asks.push(v ? askOf(v, mode) : { variable: chosen, name: chosen, mode, found: false });
    }
  }
  return asks;
}

/**
 * Troca a concessão ligada à configuração (SDK §4.4): sai a variável da `config` antiga (se nenhum outro pedido a
 * mantém), entra a da nova se o autor aprovou, e o `access` dela sobe como no diálogo de instalação. Tudo em
 * operações, para ir no mesmo passo de desfazer que grava a `config`.
 */
export function configGrantOps(doc: LogicalDocument, pluginId: string, manifest: PluginManifest, next: Record<string, unknown> | undefined, approved: string[]): Operation[] {
  const entry = doc.plugins[pluginId] as { config?: Record<string, unknown>; grants?: { capabilities?: string[]; variables?: { read?: string[]; write?: string[] }; scenes?: string[] } } | undefined;
  if (!entry || configLinks(manifest).size === 0) return [];
  const staticKeys = new Set(buildPermissionRequest(manifest, doc).variables.filter((v) => v.found).map(variableKey));
  const oldAsks = configAsks(manifest, entry.config, doc);
  const newAsks = configAsks(manifest, next, doc);
  const keep = new Set([...staticKeys, ...newAsks.map(variableKey)]);
  const grants = { capabilities: [], scenes: [], ...(entry.grants ?? {}), variables: { read: [...(entry.grants?.variables?.read ?? [])], write: [...(entry.grants?.variables?.write ?? [])] } };
  for (const a of oldAsks) if (!keep.has(variableKey(a))) grants.variables[a.mode] = grants.variables[a.mode].filter((v) => v !== a.variable);
  const ok = new Set(approved);
  for (const a of newAsks) if (a.found && ok.has(variableKey(a)) && !grants.variables[a.mode].includes(a.variable)) grants.variables[a.mode] = [...grants.variables[a.mode], a.variable].sort();
  const ptr = `/plugins/${pluginId.replace(/~/g, '~0').replace(/\//g, '~1')}`;
  const ops: Operation[] = [{ op: 'add', path: `${ptr}/grants`, value: grants }];
  ops.push(...accessOperations(doc, { pluginName: '', capabilities: [], variables: newAsks, deferred: [] }, { capabilities: [], variables: approved }));
  return ops;
}
