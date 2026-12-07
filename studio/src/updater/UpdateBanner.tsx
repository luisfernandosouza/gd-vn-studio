import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { nativeUpdater, type PendingUpdate, type UpdaterApi } from './updater';
import './update-banner.css';

type Phase = 'available' | 'downloading' | 'installing' | 'error';

/**
 * Avisa que há uma versão nova do Studio ao abrir. Só baixa e instala quando o autor aceita ("Atualizar agora");
 * "Depois" fecha o aviso e o Studio pergunta de novo na próxima vez que abrir.
 */
export function UpdateBanner({ updater }: { updater?: UpdaterApi } = {}) {
  const t = useT();
  const api = useMemo(() => updater ?? nativeUpdater(), [updater]);
  const [update, setUpdate] = useState<PendingUpdate | null>(null);
  const [phase, setPhase] = useState<Phase>('available');
  const [percent, setPercent] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    void api.check().then((found) => {
      if (alive) setUpdate(found);
    });
    return () => {
      alive = false;
    };
  }, [api]);

  if (!update) return null;

  const install = async () => {
    setPhase('downloading');
    setPercent(null);
    try {
      await update.install((p) => {
        setPercent(p);
        if (p === 100) setPhase('installing');
      });
      setPhase('installing');
    } catch {
      setPhase('error');
    }
  };

  const busy = phase === 'downloading' || phase === 'installing';
  return (
    <div className="update-banner" role="status" data-phase={phase}>
      <span className="update-banner-text">
        {phase === 'available' && t('studio/update/available', { version: update.version })}
        {phase === 'downloading' &&
          (percent === null ? t('studio/update/installing') : t('studio/update/downloading', { percent }))}
        {phase === 'installing' && t('studio/update/installing')}
        {phase === 'error' && t('studio/update/error')}
      </span>
      {phase === 'available' && (
        <>
          <button type="button" onClick={() => void install()}>
            {t('studio/update/now')}
          </button>
          <button type="button" onClick={() => setUpdate(null)}>
            {t('studio/update/later')}
          </button>
        </>
      )}
      {phase === 'error' && (
        <button type="button" onClick={() => setUpdate(null)}>
          {t('studio/update/close')}
        </button>
      )}
      {busy && <progress max={100} value={percent ?? undefined} aria-hidden="true" />}
    </div>
  );
}
