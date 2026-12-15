import type { PluginManifest } from '@vnstudio/plugin-schema';
import type { FormSchema } from '../ui/SchemaForm';

type Locales = Record<string, Record<string, string>>;

/**
 * Texto do manifesto no idioma do autor (Plugin SDK §4.4, `plugin_locales`): o idioma da interface, depois a língua sem
 * a região (`pt` de `pt-BR`), depois `default_locale`, e por fim o texto escrito no próprio manifesto.
 */
export function pluginText(manifest: Pick<PluginManifest, 'default_locale'> & { plugin_locales?: unknown }, locale: string, key: string, fallback: string): string {
  const all = (manifest.plugin_locales ?? {}) as Locales;
  const chain = [locale, locale.split('-')[0] ?? '', manifest.default_locale ?? ''];
  for (const l of chain) {
    const hit = l ? all[l]?.[key] : undefined;
    if (typeof hit === 'string' && hit !== '') return hit;
  }
  return fallback;
}

/** `params_schema` com `title`/`description` de cada propriedade traduzidos (`activity/<id>/param/<prop>/title|description`). */
export function localizeParams(manifest: Parameters<typeof pluginText>[0], locale: string, activityId: string, schema: FormSchema | undefined): FormSchema | undefined {
  if (!schema?.properties) return schema;
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([prop, p]) => {
      const base = `activity/${activityId}/param/${prop}`;
      const title = pluginText(manifest, locale, `${base}/title`, p.title ?? '');
      const description = pluginText(manifest, locale, `${base}/description`, p.description ?? '');
      return [prop, { ...p, ...(title ? { title } : {}), ...(description ? { description } : {}) }];
    }),
  );
  return { ...schema, properties };
}

/** `config_schema` com `title`/`description` traduzidos (`config/<prop>/title|description` em `plugin_locales`, Plugin SDK §4.4). */
export function localizeConfig(manifest: Parameters<typeof pluginText>[0], locale: string, schema: FormSchema): FormSchema {
  if (!schema.properties) return schema;
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([prop, p]) => {
      const title = pluginText(manifest, locale, `config/${prop}/title`, p.title ?? '');
      const description = pluginText(manifest, locale, `config/${prop}/description`, p.description ?? '');
      return [prop, { ...p, ...(title ? { title } : {}), ...(description ? { description } : {}) }];
    }),
  );
  return { ...schema, properties };
}

/** O plugin declara campos de configuração? (sem `properties`, não há formulário a mostrar.) */
export function hasConfigForm(manifest: { config_schema?: unknown } | undefined): boolean {
  const schema = manifest?.config_schema as FormSchema | undefined;
  return !!schema?.properties && Object.keys(schema.properties).length > 0;
}

