import path from '../../../cli/src/validate/path';
import { joinPath, type ProjectFs } from '../project-manager/fs';
import type { PluginVariables } from './model';

type Json = Record<string, unknown>;

/**
 * Variáveis declaradas pelos plugins do projeto (`plugin.json → variables`), para o Gerenciador mostrá-las
 * como "do plugin" (Req §5). Só lê plugins de origem `path:` em pasta, os mesmos que o validador lê; os de
 * catálogo e pacotes `.vnplugin` ainda não têm o manifesto à mão e ficam de fora da lista.
 */
export async function loadPluginVariables(fs: ProjectFs, root: string, plugins: Record<string, unknown>, locale?: string): Promise<PluginVariables[]> {
  const out: PluginVariables[] = [];
  for (const [pluginId, cfg] of Object.entries(plugins)) {
    const source = String((cfg as Json | undefined)?.source ?? '');
    if (!source.startsWith('path:')) continue;
    const dir = path.resolve(root, source.slice('path:'.length));
    try {
      const manifest = JSON.parse(await fs.readText(joinPath(dir, 'plugin.json'))) as Json;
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
