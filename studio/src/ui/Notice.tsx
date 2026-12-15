import './ui.css';
import type { ReactNode } from 'react';
import { IconButton } from './IconButton';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export interface NoticeProps {
  tone?: NoticeTone;
  children: ReactNode;
  /** Com `onClose`, mostra o botão de fechar com este nome (já traduzido). */
  closeLabel?: string;
  onClose?: () => void;
  className?: string;
}

/**
 * Aviso em linguagem simples (F2.4, #291). Erro e alerta usam `role="alert"` (lido na hora);
 * informação e sucesso usam `role="status"` (lido quando o leitor de tela estiver livre).
 */
export function Notice({ tone = 'info', children, closeLabel, onClose, className }: NoticeProps) {
  const urgent = tone === 'error' || tone === 'warning';
  return (
    <div role={urgent ? 'alert' : 'status'} className={['ui-notice', `ui-notice-${tone}`, className].filter(Boolean).join(' ')}>
      <div className="ui-notice-body">{children}</div>
      {onClose && closeLabel && <IconButton label={closeLabel} icon="✕" onClick={onClose} />}
    </div>
  );
}
