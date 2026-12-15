import './ui.css';
import { useId, type ReactNode } from 'react';

export interface PanelProps {
  title: string;
  /** Botões do cabeçalho (ex.: `IconButton`). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Painel com título: uma região nomeada que o leitor de tela encontra (F2.4, #291). */
export function Panel({ title, actions, children, className }: PanelProps) {
  const id = useId();
  return (
    <section className={['ui-panel', className].filter(Boolean).join(' ')} aria-labelledby={id}>
      <header className="ui-panel-header">
        <h2 id={id}>{title}</h2>
        {actions && <div className="ui-panel-actions">{actions}</div>}
      </header>
      <div className="ui-panel-body">{children}</div>
    </section>
  );
}
