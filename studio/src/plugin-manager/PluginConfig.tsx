import type { PluginManifest } from '@vnstudio/plugin-schema';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import type { DocumentStore } from '../document';
import { lab } from '../document/label';
import { useI18n, useT } from '../i18n';
import { buildCatalog } from '../scene-editor/logic';
import { DeclaredPicker } from '../scene-editor/pickers';
import { SchemaForm, type FormSchema, type RenderFormat } from '../ui';
import { localizeConfig } from './locale';

const ptr = (id: string): string => `/plugins/${id.replace(/~/g, '~0').replace(/\//g, '~1')}`;

const IMAGE = new Set(['image', 'sprite', 'background']);

/**
 * Formulário da `config` do plugin (Req §5, F4.4 #310): gerado do `config_schema` do manifesto, com seletor pelo nome
 * para variável, asset, cena e personagem (nunca o id digitado). Grava só em `plugins.json → <id>.config`, como um passo
 * de desfazer; não toca nas permissões nem na configuração de outros plugins (Plugin SDK §10.4.1).
 */
export function PluginConfig({ store, pluginId, manifest }: { store: DocumentStore; pluginId: string; manifest: PluginManifest }) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const doc = useStore(store, (s) => s.doc);
  const entry = doc.plugins[pluginId] as { config?: unknown } | undefined;
  const schema = useMemo(() => localizeConfig(manifest, locale, manifest.config_schema as FormSchema), [manifest, locale]);
  const renderFormat = useMemo<RenderFormat>(
    () => (format, { label, value, schema: field, onChange }) => {
      if (format === 'vn-variable') {
        const type = String(field['vn-variable-type'] ?? '');
        const options = buildCatalog(doc, '')
          .filter((v) => (v.group === 'global' || v.group === 'character') && (!type || v.type === type))
          .map((v) => ({ value: v.id, label: v.label }));
        return <DeclaredPicker label={label} value={value} options={options} emptyHint={t('studio/plugins/config/no_variables')} onChange={onChange} />;
      }
      if (format === 'vn-asset') {
        const type = String(field['vn-asset-type'] ?? '');
        const kind = type.startsWith('audio') ? 'audio' : IMAGE.has(type) ? 'image' : 'any';
        const options = Object.entries(doc.assets as Record<string, { type?: string }>)
          .filter(([, a]) => kind === 'any' || (kind === 'audio' ? String(a.type).startsWith('audio') : IMAGE.has(String(a.type))))
          .map(([id]) => ({ value: id, label: id }));
        return <DeclaredPicker label={label} value={value} options={options} emptyHint={t('studio/plugins/config/no_assets')} onChange={onChange} />;
      }
      if (format === 'vn-scene') {
        const options = Object.values(doc.scenes as Record<string, { id: string; title?: string }>).map((s) => ({ value: s.id, label: s.title ?? s.id }));
        return <DeclaredPicker label={label} value={value} options={options} emptyHint="—" onChange={onChange} />;
      }
      if (format === 'vn-character') {
        const options = Object.values(doc.characters as Record<string, { id: string; name?: string }>).map((c) => ({ value: c.id, label: c.name ?? c.id }));
        return <DeclaredPicker label={label} value={value} options={options} emptyHint="—" onChange={onChange} />;
      }
      return null;
    },
    [doc, t],
  );
  const write = (next: Record<string, unknown> | undefined, typing?: boolean): void => {
    const path = `${ptr(pluginId)}/config`;
    const has = entry !== undefined && Object.hasOwn(entry, 'config');
    store.applyEdit(next === undefined ? (has ? [{ op: 'remove', path }] : []) : [{ op: 'add', path, value: next }], {
      label: lab('plugin_config', { id: pluginId }),
      autoTest: true,
      coalesceKey: typing ? `plugin-config/${pluginId}` : undefined,
    });
  };
  return (
    <div className="plm-config" data-config={pluginId}>
      <SchemaForm schema={schema} value={entry?.config} onChange={write} renderFormat={renderFormat} />
    </div>
  );
}
