import type { PluginManifest } from '@vnstudio/plugin-schema';
import { lt } from 'semver';
import { useCallback, useEffect, useState } from 'react';
import type { CatalogIndex } from '../../../cli/src/plugins/catalog';
import { installableVersions } from '../../../cli/src/plugins/catalog';
import { readLock } from './lock';
import type { DocumentStore } from '../document';
import { t as tNow, useT } from '../i18n';
import { createEmbeddedMinigame } from './embedded';
import { PluginInstallError } from './errors';
import { accessSentences, commitInstall, planInstall, type InstallPlan } from './install';
import type { PluginManagerIo } from './io';
import { listInstalled, pluginUsages, removePlugin, setPluginEnabled, storeInProject, trustPlugin, type InstalledPlugin, type PluginUsage } from './manage';
import { variableKey, type PermissionDecision } from './permissions';
import { restoreMissing } from './restore';
import { usePluginRevision } from './revision';
import { loadOfficialCatalog, type InstallSource } from './sources';
import { LOCAL_WARNING } from './trust';
import { hasConfigForm } from './locale';
import { PluginConfig } from './PluginConfig';
import './plugin-manager.css';

export interface PluginManagerProps {
  store: DocumentStore;
  io: PluginManagerIo;
  root: string;
  /** Escolhe um `.vnplugin` no disco (diálogo nativo). */
  pickFiles?: (title: string) => Promise<string[] | null>;
  /** Manifestos dos plugins do projeto, por id (F4.4): quem declara `config_schema` ganha o formulário de configuração. */
  manifests?: ReadonlyMap<string, PluginManifest>;
}

const TRUST_LABEL: Record<InstalledPlugin['trust'], string> = { official: 'studio/plugins/trust_official', reviewed: 'studio/plugins/trust_reviewed', local: 'studio/plugins/trust_local' };
const GITHUB_RE = /^(?:github:|https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;

/** O quadro abre no fim da tela, longe do botão: rola até ele e leva o foco, para o clique não parecer sem efeito (#395). */
const showDialog = (el: HTMLElement | null): void => {
  el?.focus({ preventScroll: true });
  el?.scrollIntoView?.({ block: 'nearest' });
};

/** Plugin Manager (Req §5; Plugin SDK §4.1, §4.3; spec 09 §3): instala, concede, confirma e guarda plugins. */
export function PluginManager({ store, io, root, pickFiles, manifests }: PluginManagerProps) {
  const t = useT();
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [catalog, setCatalog] = useState<CatalogIndex | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [plan, setPlan] = useState<InstallPlan | null>(null);
  const [decisions, setDecisions] = useState<Record<string, PermissionDecision>>({});
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [github, setGithub] = useState('');
  const [minigame, setMinigame] = useState('');
  const [removing, setRemoving] = useState<{ plugin: InstalledPlugin; usages: PluginUsage[] } | null>(null);

  const revision = usePluginRevision((s) => s.revision);
  const refresh = useCallback(async () => setInstalled(await listInstalled(io, root, store.getState().doc)), [io, root, store]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
    return store.subscribe(() => void refresh());
  }, [refresh, store, revision]);

  const loadCatalog = useCallback(async () => {
    setCatalogError(null);
    try {
      setCatalog(await loadOfficialCatalog(io));
    } catch (err) {
      setCatalogError(describe(err));
    }
  }, [io]);

  useEffect(() => {
    queueMicrotask(() => void loadCatalog());
  }, [loadCatalog]);

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const startInstall = (src: InstallSource): Promise<void> =>
    run(async () => {
      const lock = await readLock(io.fs, root);
      const next = await planInstall(io, store.getState().doc, lock, src, root);
      setDecisions(Object.fromEntries(next.items.map((i) => [i.prepared.id, i.initial])));
      setConfirmed(new Set());
      setPlan(next);
    });

  const confirmInstall = (): Promise<void> =>
    run(async () => {
      if (!plan) return;
      const first = plan.items[0]!;
      await commitInstall(store, io, root, plan, decisions, confirmed);
      setPlan(null);
      const localNote = first.prepared.trust === 'local' ? ` ${t('studio/plugins/local_note')}` : '';
      setNotice(`${t('studio/plugins/installed_notice', { name: String(first.prepared.manifest.name ?? first.prepared.id) })}${localNote}`);
    });

  const toggle = (id: string, kind: 'capabilities' | 'variables', key: string): void =>
    setDecisions((d) => {
      const cur = d[id] ?? { capabilities: [], variables: [] };
      const list = cur[kind];
      return { ...d, [id]: { ...cur, [kind]: list.includes(key) ? list.filter((k) => k !== key) : [...list, key] } };
    });

  const installFromGithub = (): void => {
    const m = GITHUB_RE.exec(github.trim());
    if (!m) {
      setError(t('studio/plugins/err_repo'));
      return;
    }
    void startInstall({ kind: 'github', owner: m[1]!, repo: m[2]! });
  };

  const installFromFile = async (): Promise<void> => {
    const picked = await pickFiles?.(t('studio/plugins/pick_title'));
    if (picked?.[0]) await startInstall({ kind: 'file', path: picked[0] });
  };

  const askRemove = (plugin: InstalledPlugin): void =>
    setRemoving({ plugin, usages: plugin.namespace ? pluginUsages(store.getState().doc, plugin.namespace) : [] });

  const installedById = new Map(installed.map((p) => [p.id, p]));
  const missing = installed.filter((p) => p.missingPackage);

  const download = (): Promise<void> =>
    run(async () => {
      const r = await restoreMissing(io, root, store.getState().doc);
      if (r.failed[0]) throw r.failed[0].error;
      setNotice(t('studio/plugins/downloaded'));
    });

  return (
    <section className="plugin-manager" aria-labelledby="plm-title">
      <h2 id="plm-title">{t('studio/plugins/title')}</h2>
      {error && <p role="alert" className="plm-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <h3>{t('studio/plugins/in_project')}</h3>
      {missing.length > 0 && (
        <p role="status" className="plm-warn">
          {t('studio/plugins/missing_package', { names: missing.map((p) => p.id).join(', ') })}{' '}
          <button type="button" disabled={busy} onClick={() => void download()}>
            {t('studio/plugins/download')}
          </button>
        </p>
      )}
      {installed.length === 0 ? (
        <p>{t('studio/plugins/none')}</p>
      ) : (
        <ul className="plm-list">
          {installed.map((p) => (
            <li key={p.id} data-plugin={p.id}>
              <div>
                <strong>{p.name}</strong> <span>{p.version}</span>{' '}
                <span className="plm-badge">{t(TRUST_LABEL[p.trust])}</span>
                {p.embedded && <span className="plm-badge">{t('studio/plugins/badge_embedded')}</span>}
                {p.vendored && <span className="plm-badge">{t('studio/plugins/badge_vendored')}</span>}
                {p.linkedPath && <span className="plm-badge">{t('studio/plugins/badge_dev', { path: p.linkedPath })}</span>}
                {!p.trusted && <span className="plm-badge plm-warn">{t('studio/plugins/badge_untrusted')}</span>}
                {!p.enabled && <span className="plm-badge plm-warn">{t('studio/plugins/badge_disabled')}</span>}
              </div>
              <div className="plm-actions">
                {!p.missingFromLock && (
                  <button type="button" disabled={busy} onClick={() => void run(async () => setPluginEnabled(store, io, root, p.id, !p.enabled))} aria-label={`${t(p.enabled ? 'studio/plugins/disable' : 'studio/plugins/enable')}: ${p.name}`}>
                    {t(p.enabled ? 'studio/plugins/disable' : 'studio/plugins/enable')}
                  </button>
                )}
                {!p.trusted && (
                  <button type="button" disabled={busy} onClick={() => void run(async () => trustPlugin(io, root, p.id))} aria-label={`${t('studio/plugins/confirm')}: ${p.name}`}>
                    {t('studio/plugins/confirm')}
                  </button>
                )}
                {p.source.startsWith('catalog:') || p.source.startsWith('github:') ? (
                  <button type="button" disabled={busy} onClick={() => void run(async () => {
                    const r = await storeInProject(store, io, root, p.id);
                    setNotice(t(r.suggestLfs ? 'studio/plugins/stored_lfs' : 'studio/plugins/stored', { path: r.path }));
                  })} aria-label={`${t('studio/plugins/store')}: ${p.name}`}>
                    {t('studio/plugins/store')}
                  </button>
                ) : null}
                {!p.linkedPath && (
                  <button type="button" disabled={busy} onClick={() => askRemove(p)} aria-label={`${t('studio/plugins/remove')}: ${p.name}`}>
                    {t('studio/plugins/remove')}
                  </button>
                )}
              </div>
              {manifests?.get(p.id) && hasConfigForm(manifests.get(p.id)) && (
                <details className="plm-config-box">
                  <summary>{t('studio/plugins/config/title', { name: p.name })}</summary>
                  <PluginConfig store={store} pluginId={p.id} manifest={manifests.get(p.id)!} />
                </details>
              )}
              {p.missingFromLock && <p className="plm-warn">{t('studio/plugins/missing_lock')}</p>}
            </li>
          ))}
        </ul>
      )}

      {removing && (
        <div ref={showDialog} tabIndex={-1} role="dialog" aria-label={t('studio/plugins/remove_label', { name: removing.plugin.name })} className="plm-dialog">
          <h3>{t('studio/plugins/remove_title', { name: removing.plugin.name })}</h3>
          {removing.usages.length > 0 ? (
            <>
              <p>{t('studio/plugins/remove_uses')}</p>
              <ul>
                {removing.usages.map((u) => (
                  <li key={`${u.where}/${u.variable}`}>
                    {t('studio/plugins/uses_item', { where: u.where, variable: u.variable })}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('studio/plugins/remove_none')}</p>
          )}
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            await removePlugin(store, io, root, removing.plugin.id);
            setRemoving(null);
          })}>
            {t('studio/plugins/remove_confirm')}
          </button>{' '}
          <button type="button" onClick={() => setRemoving(null)}>
            {t('studio/plugins/cancel')}
          </button>
        </div>
      )}

      <h3>{t('studio/plugins/catalog')}</h3>
      {catalogError && (
        <p role="status">
          {catalogError}{' '}
          <button type="button" onClick={() => void loadCatalog()}>
            {t('studio/plugins/retry')}
          </button>
        </p>
      )}
      {catalog && (
        <ul className="plm-list">
          {catalog.plugins.length === 0 && <li>{t('studio/plugins/catalog_empty')}</li>}
          {catalog.plugins.map((entry) => {
            const versions = installableVersions(entry);
            const latest = versions[versions.length - 1];
            const have = installedById.get(entry.id);
            // só o plugin que veio do catálogo troca de versão por aqui; a config e as concessões ficam (commitInstall)
            const newer = !!have && !!latest && have.source.startsWith('catalog:') && !!have.version && lt(have.version, latest.version);
            return (
              <li key={entry.id} data-catalog={entry.id}>
                <span>
                  <strong>{entry.id}</strong> {latest?.version}
                </span>
                <button type="button" disabled={busy || !latest || (!!have && !newer)} onClick={() => void startInstall({ kind: 'catalog', id: entry.id })}>
                  {newer ? t('studio/plugins/update') : have ? t('studio/plugins/installed') : t('studio/plugins/install')}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <h3>{t('studio/plugins/other_source')}</h3>
      <p>{t('studio/plugins/third_party')}</p>
      <div className="plm-row">
        <label>
          {t('studio/plugins/github_repo')}
          <input value={github} onChange={(e) => setGithub(e.target.value)} placeholder={t('studio/plugins/github_ph')} />
        </label>
        <button type="button" disabled={busy || !github.trim()} onClick={installFromGithub}>
          {t('studio/plugins/install_github')}
        </button>
        <button type="button" disabled={busy || !pickFiles} onClick={() => void installFromFile()}>
          {t('studio/plugins/pick_file')}
        </button>
      </div>

      <h3>{t('studio/plugins/new_minigame')}</h3>
      <div className="plm-row">
        <label>
          {t('studio/plugins/minigame_name')}
          <input value={minigame} onChange={(e) => setMinigame(e.target.value)} placeholder="quiz" />
        </label>
        <button type="button" disabled={busy || !minigame.trim()} onClick={() => void run(async () => {
          const r = await createEmbeddedMinigame(store, io, root, { name: minigame });
          setMinigame('');
          setNotice(t('studio/plugins/minigame_created', { folder: r.folder }));
        })}>
          {t('studio/plugins/create_minigame')}
        </button>
      </div>

      {plan && (
        <div ref={showDialog} tabIndex={-1} role="dialog" aria-label={t('studio/plugins/perm_dialog')} className="plm-dialog">
          {plan.items.map((item) => {
            const id = item.prepared.id;
            const decision = decisions[id] ?? item.initial;
            const name = item.request.pluginName;
            return (
              <fieldset key={id} data-permissions={id}>
                <legend>
                  {t('studio/plugins/legend', { verb: item.update ? t('studio/plugins/update') : t('studio/plugins/install'), name, version: item.prepared.version })}
                  {item.requiredBy ? t('studio/plugins/required_by', { by: item.requiredBy }) : ''}
                </legend>
                {item.request.capabilities.length + item.request.variables.length === 0 && <p>{t('studio/plugins/no_perms')}</p>}
                {item.request.capabilities.map((c) => (
                  <label key={c.capability} className="plm-check">
                    <input type="checkbox" checked={decision.capabilities.includes(c.capability)} onChange={() => toggle(id, 'capabilities', c.capability)} />
                    {c.phrase}
                    {item.newlyAsked.includes(c.capability) && <em> {t('studio/plugins/new')}</em>}
                  </label>
                ))}
                {item.request.variables.map((v) => {
                  const key = variableKey(v);
                  return (
                    <label key={key} className="plm-check">
                      <input type="checkbox" disabled={!v.found} checked={decision.variables.includes(key)} onChange={() => toggle(id, 'variables', key)} />
                      {t(v.mode === 'read' ? 'studio/plugins/wants_read' : 'studio/plugins/wants_write', { name: v.name })}
                      {!v.found && <em> {t('studio/plugins/var_missing')}</em>}
                      {item.newlyAsked.includes(key) && <em> {t('studio/plugins/new')}</em>}
                    </label>
                  );
                })}
                {item.request.deferred.length > 0 && <p>{t('studio/plugins/deferred')}</p>}
                {item.destructive && (
                  <label className="plm-check plm-warn">
                    <input
                      type="checkbox"
                      checked={confirmed.has(id)}
                      onChange={() => setConfirmed(new Set(confirmed.has(id) ? [...confirmed].filter((c) => c !== id) : [...confirmed, id]))}
                    />
                    {t('studio/plugins/migration_destructive', { name })}
                  </label>
                )}
              </fieldset>
            );
          })}
          {accessSentences(plan, decisions).map((s) => (
            <p key={s} className="plm-access">{s}</p>
          ))}
          {plan.warnings.map((w) => (
            <p key={w} role="note" className="plm-warn">{w === LOCAL_WARNING ? t('studio/plugins/local_warning') : w}</p>
          ))}
          <button type="button" disabled={busy || plan.items.some((i) => i.destructive && !confirmed.has(i.prepared.id))} onClick={() => void confirmInstall()}>
            {t('studio/plugins/install')}
          </button>{' '}
          <button type="button" onClick={() => setPlan(null)}>
            {t('studio/plugins/cancel')}
          </button>
        </div>
      )}
    </section>
  );
}

const describe = (err: unknown): string => (err instanceof PluginInstallError ? err.message : tNow('studio/plugins/wrong', { detail: (err as Error).message }));
