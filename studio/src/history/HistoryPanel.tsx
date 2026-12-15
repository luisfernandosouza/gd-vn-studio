import { useCallback, useEffect, useState } from 'react';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import type { ProjectFs } from '../project-manager/fs';
import { commitNamedPoint, type EntityConflict, type GitClient, type Side } from './git';
import { nativeGit } from './native-git';
import { applyRetention, createPoint, historySize, listPoints, restorePoint, type HistoryPoint } from './points';
import { reloadProjectFromDisk } from './reload';
import './history.css';

export interface HistoryPanelProps {
  fs: ProjectFs;
  root: string;
  store: DocumentStore;
  /** Cliente Git; sem ele usa o do app (e `null` fora do Tauri). Testes passam o próprio. */
  git?: GitClient | null;
  /** Recarrega o documento depois de restaurar ou receber (testes trocam). */
  reload?: (fs: ProjectFs, root: string) => Promise<void>;
}

const formatSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Histórico de versões e, se o projeto estiver no Git, "Enviar" e "Receber" (Req §8). */
export function HistoryPanel({ fs, root, store, git: gitProp, reload = reloadProjectFromDisk }: HistoryPanelProps) {
  const t = useT();
  const [git] = useState<GitClient | null>(() => (gitProp !== undefined ? gitProp : nativeGit(fs, root)));
  const [points, setPoints] = useState<HistoryPoint[]>([]);
  const [size, setSize] = useState(0);
  const [name, setName] = useState('');
  const [inRepo, setInRepo] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflicts, setConflicts] = useState<EntityConflict[]>([]);
  const [choices, setChoices] = useState<Record<string, Side>>({});

  const refresh = useCallback(async () => {
    setPoints(await listPoints(fs, root));
    setSize(await historySize(fs, root));
  }, [fs, root]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      await refresh();
      const repo = git ? await git.isRepo() : false;
      if (!alive) return;
      setInRepo(repo);
      if (repo && git) setConflicts((await git.pendingConflicts().catch(() => [])) as EntityConflict[]);
    })();
    return () => {
      alive = false;
    };
  }, [git, refresh]);

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      await refresh().catch(() => undefined);
      setBusy(false);
    }
  };

  const createNamed = () =>
    run(async () => {
      const label = name.trim();
      if (!label) return null;
      await store.flush();
      await createPoint(fs, root, { kind: 'named', name: label });
      await applyRetention(fs, root);
      setName('');
      if (git && inRepo) await commitNamedPoint(git, label);
      return t('studio/history/created', { name: label });
    });

  const restore = (point: HistoryPoint) =>
    run(async () => {
      await store.flush();
      await restorePoint(fs, root, point.id);
      await reload(fs, root);
      return t('studio/history/restored');
    });

  const send = () =>
    run(async () => {
      if (!git) return null;
      await store.flush();
      await git.commit('Studio: enviar');
      await git.push();
      return t('studio/history/git/sent');
    });

  const afterMerge = async () => {
    await reload(fs, root);
    setConflicts([]);
    setChoices({});
  };

  const receive = () =>
    run(async () => {
      if (!git) return null;
      await store.flush();
      const result = await git.receive();
      if (result.status === 'conflicts') {
        setConflicts(result.conflicts);
        setChoices({});
        return t('studio/history/git/conflicts', { count: result.conflicts.length });
      }
      if (result.status === 'merged') await afterMerge();
      return t(result.status === 'merged' ? 'studio/history/git/received' : 'studio/history/git/up_to_date');
    });

  const finish = () =>
    run(async () => {
      if (!git) return null;
      for (const c of conflicts) await git.resolve(c.path, choices[c.path] ?? 'mine');
      await git.finishReceive();
      await afterMerge();
      return t('studio/history/git/received');
    });

  const abort = () =>
    run(async () => {
      await git?.abortReceive();
      setConflicts([]);
      return null;
    });

  const kindLabel = (p: HistoryPoint) => t(`studio/history/kind/${p.kind}`);

  return (
    <section className="history-panel" aria-labelledby="history-title">
      <h2 id="history-title">{t('studio/history/title')}</h2>
      <p>{t('studio/history/intro')}</p>
      <p className="history-size">{t('studio/history/space', { size: formatSize(size) })}</p>

      <form
        className="history-create"
        onSubmit={(e) => {
          e.preventDefault();
          void createNamed();
        }}
      >
        <label>
          {t('studio/history/name_label')}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('studio/history/name_placeholder')} />
        </label>
        <button type="submit" disabled={busy || name.trim() === ''}>
          {t('studio/history/create')}
        </button>
      </form>

      {error && <p role="alert">{t('studio/history/error', { detail: error })}</p>}
      {message && <p role="status">{message}</p>}

      {points.length === 0 ? (
        <p>{t('studio/history/empty')}</p>
      ) : (
        <ul className="history-points">
          {points.map((p) => (
            <li key={p.id} data-kind={p.kind}>
              <time dateTime={new Date(p.at).toISOString()}>{new Date(p.at).toLocaleString()}</time> <span className="history-kind">{kindLabel(p)}</span>
              {p.name && <strong> {p.name}</strong>}
              {p.buildIds && p.buildIds.length > 0 && <small> {t('studio/history/build_ids', { ids: p.buildIds.join(', ') })}</small>}
              <button type="button" disabled={busy} onClick={() => void restore(p)} aria-label={t('studio/history/restore_aria', { when: new Date(p.at).toLocaleString() })}>
                {t('studio/history/restore')}
              </button>
            </li>
          ))}
        </ul>
      )}

      {git && inRepo && (
        <section className="history-git" aria-labelledby="history-git-title">
          <h3 id="history-git-title">{t('studio/history/git/title')}</h3>
          {conflicts.length === 0 ? (
            <div>
              <button type="button" disabled={busy} onClick={() => void send()}>
                {t('studio/history/git/send')}
              </button>{' '}
              <button type="button" disabled={busy} onClick={() => void receive()}>
                {t('studio/history/git/receive')}
              </button>
            </div>
          ) : (
            <div>
              <p>{t('studio/history/git/conflicts_intro')}</p>
              <ul>
                {conflicts.map((c) => (
                  <li key={c.path}>
                    <strong>{c.label}</strong> <span className="history-kind">{t(`studio/history/git/entity/${c.kind}`)}</span>
                    <fieldset>
                      <legend className="visually-hidden">{c.label}</legend>
                      {(['mine', 'theirs'] as const).map((side) => (
                        <label key={side}>
                          <input type="radio" name={`conflict-${c.path}`} checked={(choices[c.path] ?? 'mine') === side} onChange={() => setChoices({ ...choices, [c.path]: side })} />
                          {t(`studio/history/git/${side}`)}
                        </label>
                      ))}
                    </fieldset>
                  </li>
                ))}
              </ul>
              <button type="button" disabled={busy} onClick={() => void finish()}>
                {t('studio/history/git/finish')}
              </button>{' '}
              <button type="button" disabled={busy} onClick={() => void abort()}>
                {t('studio/history/git/abort')}
              </button>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
