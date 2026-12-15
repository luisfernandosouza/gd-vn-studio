import type { PluginManifest } from '@vnstudio/plugin-schema';
import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { DocumentStore } from '../document';
import { lab } from '../document/label';
import { useI18n, useT } from '../i18n';
import { buildCatalog } from '../scene-editor/logic';
import { DeclaredPicker } from '../scene-editor/pickers';
import { SchemaForm, type FormSchema, type RenderFormat } from '../ui';
import { localizeConfig } from './locale';
import { configAsks, configGrantOps, configLinks, variableKey } from './permissions';

const ptr = (id: string): string => `/plugins/${id.replace(/~/g, '~0').replace(/\//g, '~1')}`;

const IMAGE = new Set(['image', 'sprite', 'background']);

/**
 * Formulário da `config` do plugin (Req §5, F4.4 #310): gerado do `config_schema` do manifesto, com seletor pelo nome
 * para variável, asset, cena e personagem (nunca o id digitado). Grava só em `plugins.json → <id>.config`, como um passo
 * de desfazer; nunca toca na configuração de outros plugins (Plugin SDK §10.4.1). A única permissão que mexe é a ligada
 * à configuração (§4.4): quando um campo `vn-variable` é citado em `variable_permissions` como `$config.<campo>`, escolher
 * a variável abre o diálogo de permissão (§4.1) e a concessão é gravada com o id real, no mesmo passo de desfazer;
 * trocar a variável troca a concessão; recusar não grava a troca.
 */
export function PluginConfig({ store, pluginId, manifest }: { store: DocumentStore; pluginId: string; manifest: PluginManifest }) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const doc = useStore(store, (s) => s.doc);
  const entry = doc.plugins[pluginId] as { config?: unknown } | undefined;
  const links = useMemo(() => configLinks(manifest), [manifest]);
  const [pending, setPending] = useState<{ next: Record<string, unknown> | undefined; decision: string[] } | null>(null);
  const schema = useMemo(() => localizeConfig(manifest, locale, manifest.config_schema as FormSchema), [manifest, locale]);
  const renderFormat = useMemo<RenderFormat>(
    () => (format, { name, label, value, schema: field, onChange }) => {
      if (format === 'vn-variable') {
        const type = String(field['vn-variable-type'] ?? '');
        const needsWrite = links.get(name)?.has('write') === true;
        const options = buildCatalog(doc, '')
          .filter((v) => (v.group === 'global' || v.group === 'character') && (!type || v.type === type) && (!needsWrite || v.writable))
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
    [doc, t, links],
  );
  const commit = (next: Record<string, unknown> | undefined, typing: boolean | undefined, approved: string[]): void => {
    const path = `${ptr(pluginId)}/config`;
    const has = entry !== undefined && Object.hasOwn(entry, 'config');
    const ops = [...(next === undefined ? (has ? [{ op: 'remove' as const, path }] : []) : [{ op: 'add' as const, path, value: next }]), ...configGrantOps(doc, pluginId, manifest, next, approved)];
    if (ops.length === 0) return;
    store.applyEdit(ops, {
      label: lab('plugin_config', { id: pluginId }),
      autoTest: true,
      coalesceKey: typing ? `plugin-config/${pluginId}` : undefined,
    });
  };
  const write = (next: Record<string, unknown> | undefined, typing?: boolean): void => {
    // Escolher outra variável num campo ligado a `variable_permissions` pede a permissão antes de gravar (SDK §4.4).
    const before = configAsks(manifest, entry?.config as Record<string, unknown> | undefined, doc).map(variableKey).sort().join(',');
    const asks = configAsks(manifest, next, doc);
    const after = asks.map(variableKey).sort().join(',');
    if (before !== after && asks.length > 0) {
      setPending({ next, decision: asks.filter((a) => a.found).map(variableKey) });
      return;
    }
    // sem mudança nas variáveis escolhidas: a concessão que o autor deu (ou recusou) fica como está
    commit(next, typing, []);
  };
  const pendingAsks = pending ? configAsks(manifest, pending.next, doc) : [];
  const pendingAccess = pending ? [...new Set(pendingAsks.filter((a) => a.accessChange && pending.decision.includes(variableKey(a))).map((a) => a.accessChange!))] : [];
  return (
    <div className="plm-config" data-config={pluginId}>
      <SchemaForm schema={schema} value={entry?.config} onChange={write} renderFormat={renderFormat} />
      {pending && (
        <div role="dialog" aria-label={t('studio/plugins/perm_dialog')} className="plm-dialog">
          <p>{t('studio/plugins/config/perm_intro', { name: typeof manifest.name === 'string' ? manifest.name : pluginId })}</p>
          {pendingAsks.map((a) => (
            <label key={variableKey(a)} className="plm-check">
              <input
                type="checkbox"
                disabled={!a.found}
                checked={pending.decision.includes(variableKey(a))}
                onChange={() => setPending({ ...pending, decision: pending.decision.includes(variableKey(a)) ? pending.decision.filter((k) => k !== variableKey(a)) : [...pending.decision, variableKey(a)] })}
              />
              {t(a.mode === 'read' ? 'studio/plugins/wants_read' : 'studio/plugins/wants_write', { name: a.name })}
              {!a.found && <em> {t('studio/plugins/var_missing')}</em>}
            </label>
          ))}
          {pendingAccess.map((s) => (
            <p key={s} className="plm-access">{s}</p>
          ))}
          <button
            type="button"
            onClick={() => {
              commit(pending.next, false, pending.decision);
              setPending(null);
            }}
          >
            {t('studio/plugins/config/save')}
          </button>{' '}
          <button type="button" onClick={() => setPending(null)}>
            {t('studio/plugins/cancel')}
          </button>
        </div>
      )}
    </div>
  );
}
