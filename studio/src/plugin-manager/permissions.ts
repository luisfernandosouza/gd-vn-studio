import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { LogicalDocument, Operation } from '../document';

/**
 * Pedido de permissões em linguagem simples (Plugin SDK §4.1, Req §5): uma caixa por item e, no mesmo
 * diálogo, o ajuste do `access` das variáveis. Permissão efetiva = pedido ∩ concessão ∩ aceite.
 */

/** Frases das capacidades (SDK §4.2). A chave é o nome da capacidade sem o prefixo. */
const PHRASES: Record<string, Record<string, string>> = {
  runtime: {
    'variables.read': 'Ler as variáveis que você liberar',
    'variables.write': 'Alterar as variáveis que você liberar',
    transactions: 'Agrupar várias alterações de variáveis numa só',
    'events.emit': 'Avisar o jogo de coisas que acontecem no minijogo',
    'events.subscribe': 'Ouvir o que acontece na história e em outros plugins',
    'characters.read': 'Ver nome, cor e expressões dos personagens',
    'scenes.request': 'Pedir cenas específicas ao jogo',
    'save.data': 'Guardar dados próprios no save',
    'profile.data': 'Guardar dados e recordes do jogador entre partidas',
    'assets.read': 'Carregar imagens e sons do projeto',
    'audio.play': 'Tocar efeitos sonoros e sons de ambiente',
    'ui.overlay': 'Desenhar uma tela própria sobre o jogo',
    'input.capture': 'Receber o teclado, mouse e toque enquanto o minijogo roda',
  },
  editor: {
    panels: 'Mostrar painéis próprios no Studio',
    commands: 'Adicionar comandos e atalhos ao Studio',
    node_inspector: 'Mostrar um inspetor próprio para os passos do minijogo',
    'project.read': 'Ler cenas, variáveis e personagens do projeto',
    'project.write': 'Propor alterações ao projeto (você pode desfazer)',
    'assets.read': 'Ler as imagens e sons do projeto',
    'assets.write': 'Importar imagens e sons para o projeto',
    notifications: 'Mostrar avisos no Studio',
    preview: 'Controlar o Preview e acompanhar o estado do jogo',
    network: 'Acessar a internet',
  },
};

export const capabilityPhrase = (qualified: string): string => {
  const [side, name] = qualified.split(':') as [string, string];
  return PHRASES[side]?.[name] ?? `Usar ${name}`;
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
      for (const m of matches) {
        const name = displayName(m.def);
        const access = m.def.access ?? {};
        const accessChange =
          mode === 'write'
            ? access.plugins_write === 'granted'
              ? undefined
              : `${name} passará a aceitar alterações de plugins`
            : (access.plugins_read ?? 'none') === 'none'
              ? `${name} passará a ser legível por plugins`
              : undefined;
        variables.push({ variable: m.id, name, mode, found: true, ...(accessChange ? { accessChange } : {}) });
      }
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

/** O `grants` de `plugins.json` para a decisão (SDK §4.1). Nada além do que foi pedido. */
export function grantsFor(req: PermissionRequest, decision: PermissionDecision): Record<string, unknown> {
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
