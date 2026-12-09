import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { useProjectSession } from '../project-manager/session';
import { Section } from '../settings/fields';
import { checkSaveKey, exportSaveKeyFile, importSaveKeyFile, type KeyOutcome } from './savekey';

/** Preferências do projeto → chave de saves: exportar e importar o `.vnkey` (BS §8.1, Req §7.1 passo 4). */
export function SaveKeySection() {
  const t = useT();
  const current = useProjectSession((s) => s.current);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [outcome, setOutcome] = useState<KeyOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const root = current?.root;
  const projectId = current?.project.id;
  const keyId = (current?.project.build as { protection?: { save_key_id?: string } } | undefined)?.protection?.save_key_id;

  useEffect(() => {
    if (!root) return;
    let live = true;
    void checkSaveKey(root).then((ok) => live && setAvailable(ok));
    return () => {
      live = false;
    };
  }, [root, outcome]);

  if (!root || !projectId) return null;
  const act = async (fn: () => Promise<KeyOutcome>) => {
    setBusy(true);
    try {
      const r = await fn();
      setOutcome(r.kind === 'cancelled' ? null : r);
    } catch (e) {
      setOutcome({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const status = !keyId ? t('studio/savekey/status_none') : available === null ? '' : available ? t('studio/savekey/status_ok', { id: keyId }) : t('studio/savekey/status_missing', { id: keyId });
  return (
    <Section title={t('studio/savekey/title')} description={t('studio/savekey/description')}>
      {status && <p role="status">{status}</p>}
      <div>
        <button type="button" disabled={busy || available === false || available === null} onClick={() => void act(() => exportSaveKeyFile(root, projectId))}>
          {t('studio/savekey/export')}
        </button>{' '}
        <button type="button" disabled={busy} onClick={() => void act(() => importSaveKeyFile(root))}>
          {t('studio/savekey/import')}
        </button>
      </div>
      {outcome && <p role={outcome.kind === 'error' ? 'alert' : 'status'}>{outcome.kind === 'error' ? t('studio/savekey/error', { detail: outcome.text }) : outcome.kind === 'done' ? outcome.text : ''}</p>}
    </Section>
  );
}
