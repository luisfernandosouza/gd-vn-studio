import { useState } from 'react';
import { useStore } from 'zustand';
import { reloadProjectFromDisk } from '../history/reload';
import { useT } from '../i18n';
import type { ProjectFs } from '../project-manager/fs';
import { Dialog } from '../ui';
import type { DocumentStore } from './store';

/**
 * Outro programa mudou um arquivo que o Studio ia gravar (Git, sincronização, outro editor): nada é sobrescrito sem o
 * autor escolher, e a versão que ele não escolheu fica guardada em `.vnstudio/conflicts/`.
 */
export function ConflictDialog({ store, fs, root, reload = reloadProjectFromDisk }: { store: DocumentStore; fs: ProjectFs; root: string; reload?: (fs: ProjectFs, root: string) => Promise<void> }) {
  const t = useT();
  const conflict = useStore(store, (s) => s.conflict);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!conflict) {
    // a escolha já valeu, mas o projeto não reabriu: o autor precisa saber
    if (!error) return null;
    return (
      <Dialog title={t('studio/conflict/title')} onClose={() => setError(null)} actions={<button type="button" onClick={() => setError(null)}>{t('studio/scene/err/close')}</button>}>
        <p role="alert">{error}</p>
      </Dialog>
    );
  }
  const choose = async (keep: 'studio' | 'disk'): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await store.resolveConflict(keep);
      if (keep === 'disk') await reload(fs, root);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t('studio/conflict/title')}
      actions={
        <>
          <button type="button" disabled={busy} onClick={() => void choose('studio')}>
            {t('studio/conflict/keep_studio')}
          </button>
          <button type="button" disabled={busy} onClick={() => void choose('disk')}>
            {t('studio/conflict/keep_disk')}
          </button>
        </>
      }
    >
      <p>{t('studio/conflict/text')}</p>
      <ul>
        {conflict.files.slice(0, 8).map((f) => (
          <li key={f.rel}>
            {f.title === f.rel ? <code>{f.rel}</code> : <>{f.title} <small><code>{f.rel}</code></small></>}
          </li>
        ))}
        {conflict.files.length > 8 && <li>{t('studio/conflict/more', { count: conflict.files.length - 8 })}</li>}
      </ul>
      <p>{t('studio/conflict/backup', { folder: '.vnstudio/conflicts' })}</p>
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
