import path from '../../../cli/src/validate/path';
import { joinPath, type ProjectFs } from '../project-manager/fs';
import type { PluginVariables } from './model';
import type { PluginManagerIo } from '../plugin-manager/io';
import { readPluginManifest } from '../plugin-manager/manifests';

type Json = Record<string, unknown>;

/**
 * Variáveis declaradas pelos plugins do projeto (`plugin.json → variables`), para o Gerenciador mostrá-las
 * como "do plugin" (Req §5). Sem `io`, só lê plugins de origem `path:` em pasta; com `io`, lê também os de
 * catálogo, GitHub e pacote `.vnplugin` (F2.2, #238).
 */
export async function loadPluginVariables(fs: ProjectFs, root: string, plugins: Record<string, unknown>, locale?: string, io?: PluginManagerIo): Promise<PluginVariables[]> {
  const out: PluginVariables[] = [];
  for (const [pluginId, cfg] of Object.entries(plugins)) {
    const source = String((cfg as Json | undefined)?.source ?? '');
    // com o Plugin Manager à mão (F2.2, #238), plugins de catálogo, GitHub e pacote também entram
    if (!io && !source.startsWith('path:')) continue;
    try {
      const manifest = io
        ? ((await readPluginManifest(io, root, pluginId, cfg as { source?: string })) as unknown as Json | undefined)
        : (JSON.parse(await fs.readText(joinPath(path.resolve(root, source.slice('path:'.length)), 'plugin.json'))) as Json);
      if (!manifest) continue;
      const namespace = typeof manifest.namespace === 'string' ? manifest.namespace : '';
      if (!namespace || !Array.isArray(manifest.variables)) continue;
      const strings = ((manifest.plugin_locales as Record<string, Record<string, string>> | undefined)?.[locale ?? ''] ?? {}) as Record<string, string>;
      const names: Record<string, string> = {};
      for (const def of manifest.variables as Json[]) {
        const translated = strings[`variable/${String(def.key)}/name`];
        if (translated) names[String(def.key)] = translated;
      }
      out.push({ pluginId, namespace, pluginName: typeof manifest.name === 'string' ? manifest.name : pluginId, variables: manifest.variables as Json[], names });
    } catch {
      // manifesto ausente ou ilegível: o validador já aponta (P0xx); aqui a lista só fica sem esse plugin
    }
  }
  return out;
}
