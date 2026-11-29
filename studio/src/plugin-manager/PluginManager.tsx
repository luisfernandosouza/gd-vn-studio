import { useCallback, useEffect, useState } from 'react';
import type { CatalogIndex } from '../../../cli/src/plugins/catalog';
import { installableVersions } from '../../../cli/src/plugins/catalog';
import { readLock } from './lock';
import type { DocumentStore } from '../document';
import { createEmbeddedMinigame } from './embedded';
import { PluginInstallError } from './errors';
import { accessSentences, commitInstall, planInstall, type InstallPlan } from './install';
import type { PluginManagerIo } from './io';
import { listInstalled, pluginUsages, removePlugin, storeInProject, trustPlugin, type InstalledPlugin, type PluginUsage } from './manage';
import { variableKey, type PermissionDecision } from './permissions';
import { loadOfficialCatalog, type InstallSource } from './sources';
import { LOCAL_WARNING } from './trust';
import './plugin-manager.css';

export interface PluginManagerProps {
  store: DocumentStore;
  io: PluginManagerIo;
  root: string;
  /** Escolhe um `.vnplugin` no disco (diálogo nativo). */
  pickFiles?: (title: string) => Promise<string[] | null>;
}

const TRUST_LABEL: Record<InstalledPlugin['trust'], string> = { official: 'Oficial', reviewed: 'Revisado', local: 'Local' };
const GITHUB_RE = /^(?:github:|https:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/;

/** Plugin Manager (Req §5; Plugin SDK §4.1, §4.3; spec 09 §3): instala, concede, confirma e guarda plugins. */
export function PluginManager({ store, io, root, pickFiles }: PluginManagerProps) {
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [catalog, setCatalog] = useState<CatalogIndex | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [plan, setPlan] = useState<InstallPlan | null>(null);
  const [decisions, setDecisions] = useState<Record<string, PermissionDecision>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [github, setGithub] = useState('');
  const [minigame, setMinigame] = useState('');
  const [removing, setRemoving] = useState<{ plugin: InstalledPlugin; usages: PluginUsage[] } | null>(null);

  const refresh = useCallback(async () => setInstalled(await listInstalled(io, root, store.getState().doc)), [io, root, store]);

  useEffect(() => {
    queueMicrotask(() => void refresh());
    return store.subscribe(() => void refresh());
  }, [refresh, store]);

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
      const next = await planInstall(io, store.getState().doc, lock, src);
      setDecisions(Object.fromEntries(next.items.map((i) => [i.prepared.id, i.initial])));
      setPlan(next);
    });

  const confirmInstall = (): Promise<void> =>
    run(async () => {
      if (!plan) return;
      const first = plan.items[0]!;
      await commitInstall(store, io, root, plan, decisions);
      setPlan(null);
      const localNote = first.prepared.trust === 'local' ? ' Confirme abaixo que ele pode rodar nesta máquina.' : '';
      setNotice(`${String(first.prepared.manifest.name ?? first.prepared.id)} instalado.${localNote}`);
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
      setError('Escreva o repositório como dono/nome, por exemplo acme/cartas.');
      return;
    }
    void startInstall({ kind: 'github', owner: m[1]!, repo: m[2]! });
  };

  const installFromFile = async (): Promise<void> => {
    const picked = await pickFiles?.('Escolha o arquivo .vnplugin');
    if (picked?.[0]) await startInstall({ kind: 'file', path: picked[0] });
  };

  const askRemove = (plugin: InstalledPlugin): void =>
    setRemoving({ plugin, usages: plugin.namespace ? pluginUsages(store.getState().doc, plugin.namespace) : [] });

  const installedIds = new Set(installed.map((p) => p.id));

  return (
    <section className="plugin-manager" aria-labelledby="plm-title">
      <h2 id="plm-title">Plugins</h2>
      {error && <p role="alert" className="plm-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <h3>Neste projeto</h3>
      {installed.length === 0 ? (
        <p>Nenhum plugin instalado ainda.</p>
      ) : (
        <ul className="plm-list">
          {installed.map((p) => (
            <li key={p.id} data-plugin={p.id}>
              <div>
                <strong>{p.name}</strong> <span>{p.version}</span>{' '}
                <span className="plm-badge">{TRUST_LABEL[p.trust]}</span>
                {p.embedded && <span className="plm-badge">Deste projeto</span>}
                {p.vendored && <span className="plm-badge">Guardado no projeto</span>}
                {p.linkedPath && <span className="plm-badge">Em desenvolvimento · {p.linkedPath}</span>}
                {!p.trusted && <span className="plm-badge plm-warn">Não executa até você confirmar</span>}
              </div>
              <div className="plm-actions">
                {!p.trusted && (
                  <button type="button" disabled={busy} onClick={() => void run(async () => trustPlugin(io, root, p.id))} aria-label={`Confirmar que ${p.name} pode rodar nesta máquina`}>
                    Confirmar e permitir
                  </button>
                )}
                {p.source.startsWith('catalog:') || p.source.startsWith('github:') ? (
                  <button type="button" disabled={busy} onClick={() => void run(async () => {
                    const r = await storeInProject(store, io, root, p.id);
                    setNotice(`Pacote guardado em ${r.path}.${r.suggestLfs ? ' O arquivo passa de 10 MB: considere usar o Git LFS.' : ''}`);
                  })} aria-label={`Guardar ${p.name} no projeto`}>
                    Guardar no projeto
                  </button>
                ) : null}
                {!p.linkedPath && (
                  <button type="button" disabled={busy} onClick={() => askRemove(p)} aria-label={`Remover ${p.name}`}>
                    Remover
                  </button>
                )}
              </div>
              {p.missingFromLock && <p className="plm-warn">Falta a entrada do plugin em plugin-lock.json. Instale-o de novo.</p>}
            </li>
          ))}
        </ul>
      )}

      {removing && (
        <div role="dialog" aria-label={`Remover ${removing.plugin.name}`} className="plm-dialog">
          <h3>Remover {removing.plugin.name}?</h3>
          {removing.usages.length > 0 ? (
            <>
              <p>O jogo usa variáveis deste plugin. Elas deixam de existir:</p>
              <ul>
                {removing.usages.map((u) => (
                  <li key={`${u.where}/${u.variable}`}>
                    {u.where} usa {u.variable}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Nenhuma cena ou tela usa variáveis deste plugin.</p>
          )}
          <button type="button" disabled={busy} onClick={() => void run(async () => {
            await removePlugin(store, io, root, removing.plugin.id);
            setRemoving(null);
          })}>
            Remover do projeto
          </button>{' '}
          <button type="button" onClick={() => setRemoving(null)}>
            Cancelar
          </button>
        </div>
      )}

      <h3>Catálogo oficial</h3>
      {catalogError && (
        <p role="status">
          {catalogError}{' '}
          <button type="button" onClick={() => void loadCatalog()}>
            Tentar de novo
          </button>
        </p>
      )}
      {catalog && (
        <ul className="plm-list">
          {catalog.plugins.length === 0 && <li>O catálogo ainda não tem plugins.</li>}
          {catalog.plugins.map((entry) => {
            const versions = installableVersions(entry);
            const latest = versions[versions.length - 1];
            return (
              <li key={entry.id} data-catalog={entry.id}>
                <span>
                  <strong>{entry.id}</strong> {latest?.version}
                </span>
                <button type="button" disabled={busy || !latest || installedIds.has(entry.id)} onClick={() => void startInstall({ kind: 'catalog', id: entry.id })}>
                  {installedIds.has(entry.id) ? 'Instalado' : 'Instalar'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <h3>Instalar de outra origem</h3>
      <p>Plugins de terceiros não são revisados pela equipe: eles só rodam depois que você confirmar.</p>
      <div className="plm-row">
        <label>
          Repositório do GitHub
          <input value={github} onChange={(e) => setGithub(e.target.value)} placeholder="dono/nome" />
        </label>
        <button type="button" disabled={busy || !github.trim()} onClick={installFromGithub}>
          Instalar do GitHub
        </button>
        <button type="button" disabled={busy || !pickFiles} onClick={() => void installFromFile()}>
          Escolher arquivo .vnplugin…
        </button>
      </div>

      <h3>Novo minijogo deste projeto</h3>
      <div className="plm-row">
        <label>
          Nome do minijogo
          <input value={minigame} onChange={(e) => setMinigame(e.target.value)} placeholder="quiz" />
        </label>
        <button type="button" disabled={busy || !minigame.trim()} onClick={() => void run(async () => {
          const r = await createEmbeddedMinigame(store, io, root, { name: minigame });
          setMinigame('');
          setNotice(`Minijogo criado em ${r.folder}. Abra a pasta no Godot com "vnplugin godot open".`);
        })}>
          Criar minijogo
        </button>
      </div>

      {plan && (
        <div role="dialog" aria-label="Permissões do plugin" className="plm-dialog">
          {plan.items.map((item) => {
            const id = item.prepared.id;
            const decision = decisions[id] ?? item.initial;
            const name = item.request.pluginName;
            return (
              <fieldset key={id} data-permissions={id}>
                <legend>
                  {item.update ? 'Atualizar' : 'Instalar'} {name} {item.prepared.version}
                  {item.requiredBy ? ` (exigido por ${item.requiredBy})` : ''}
                </legend>
                {item.request.capabilities.length + item.request.variables.length === 0 && <p>Este plugin não pede nenhuma permissão.</p>}
                {item.request.capabilities.map((c) => (
                  <label key={c.capability} className="plm-check">
                    <input type="checkbox" checked={decision.capabilities.includes(c.capability)} onChange={() => toggle(id, 'capabilities', c.capability)} />
                    {c.phrase}
                    {item.newlyAsked.includes(c.capability) && <em> (novo)</em>}
                  </label>
                ))}
                {item.request.variables.map((v) => {
                  const key = variableKey(v);
                  return (
                    <label key={key} className="plm-check">
                      <input type="checkbox" disabled={!v.found} checked={decision.variables.includes(key)} onChange={() => toggle(id, 'variables', key)} />
                      Este plugin quer {v.mode === 'read' ? 'ler' : 'alterar'} <strong>{v.name}</strong>
                      {!v.found && <em> (a variável não existe neste projeto)</em>}
                      {item.newlyAsked.includes(key) && <em> (novo)</em>}
                    </label>
                  );
                })}
                {item.request.deferred.length > 0 && <p>Variáveis escolhidas na configuração do plugin pedem a permissão depois, quando você escolher.</p>}
              </fieldset>
            );
          })}
          {accessSentences(plan, decisions).map((s) => (
            <p key={s} className="plm-access">{s}</p>
          ))}
          {plan.warnings.map((w) => (
            <p key={w} role="note" className="plm-warn">{w === 'Este plugin não foi revisado pela equipe. Ele pode fazer qualquer coisa no jogo.' ? LOCAL_WARNING : w}</p>
          ))}
          <button type="button" disabled={busy} onClick={() => void confirmInstall()}>
            Instalar
          </button>{' '}
          <button type="button" onClick={() => setPlan(null)}>
            Cancelar
          </button>
        </div>
      )}
    </section>
  );
}

const describe = (err: unknown): string => (err instanceof PluginInstallError ? err.message : `Algo deu errado: ${(err as Error).message}`);
