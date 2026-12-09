import '../settings/settings.css';
import { useState } from 'react';
import { useT } from '../i18n';
import { usePasswordRequest } from './savekey';

export const MIN_KEY_PASSWORD = 8;

/** Senha do `.vnkey`: ao exportar pede duas vezes; ao importar, uma. Montado uma vez no App. */
export function PasswordDialog() {
  const request = usePasswordRequest((s) => s.request);
  // Uma instância por pedido: os campos começam vazios sem efeito de limpeza.
  return request ? <PasswordForm key={request.id} request={request} /> : null;
}

function PasswordForm({ request }: { request: NonNullable<ReturnType<typeof usePasswordRequest.getState>['request']> }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const exporting = request.mode === 'export';
  const problem = exporting ? (password.length < MIN_KEY_PASSWORD ? t('studio/savekey/too_short') : password !== again ? t('studio/savekey/mismatch') : null) : password === '' ? ' ' : null;
  const close = (value: string | null) => {
    usePasswordRequest.setState({ request: null });
    request.resolve(value);
  };
  return (
    <div className="key-dialog-backdrop" role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-title"
        className="key-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) close(password);
        }}
        onKeyDown={(e) => e.key === 'Escape' && close(null)}
      >
        <h3 id="pw-title">{t(exporting ? 'studio/savekey/password_title_export' : 'studio/savekey/password_title_import')}</h3>
        {exporting && <p>{t('studio/savekey/password_hint')}</p>}
        <label>
          {t('studio/savekey/password_label')}
          <input autoFocus type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {exporting && (
          <label>
            {t('studio/savekey/password_again')}
            <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
        )}
        {problem && problem.trim() && password !== '' && <p role="alert">{problem}</p>}
        <div className="key-dialog-actions">
          <button type="button" onClick={() => close(null)}>
            {t('studio/savekey/cancel')}
          </button>
          <button type="submit" disabled={!!problem}>
            {t('studio/savekey/confirm')}
          </button>
        </div>
      </form>
    </div>
  );
}
