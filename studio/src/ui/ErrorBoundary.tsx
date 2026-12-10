import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { useT } from '../i18n';
import { errorDetails } from './error-details';

export interface ErrorBoundaryProps {
  /** Nome do editor como o autor o vê ("Editor de cenas"); vai na mensagem e nos detalhes. */
  scope: string;
  children: ReactNode;
  /**
   * O que "Recarregar" faz. Sem isto, só monta o conteúdo de novo (editor); na raiz, recarrega o Studio.
   */
  onReload?: () => void | Promise<void>;
  /** `editor` (padrão) ou `app`: muda o texto do botão de recarregar. */
  level?: 'editor' | 'app';
}

interface State {
  error: Error | null;
  componentStack: string;
  /** Sobe a cada "Recarregar": monta os filhos do zero. */
  attempt: number;
}

function Fallback({ scope, level, details, onReload }: { scope: string; level: 'editor' | 'app'; details: string; onReload: () => void }) {
  const t = useT();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };
  return (
    <section className="error-boundary" role="alert" aria-labelledby="error-boundary-title">
      <h2 id="error-boundary-title">{t('studio/error_boundary/title', { scope })}</h2>
      <p>{t('studio/error_boundary/safe')}</p>
      <div className="error-boundary-actions">
        <button type="button" onClick={onReload}>
          {t(level === 'app' ? 'studio/error_boundary/reload_app' : 'studio/error_boundary/reload_editor')}
        </button>
        <button type="button" onClick={() => void copyDetails()}>
          {t('studio/error_boundary/copy')}
        </button>
      </div>
      {copy !== 'idle' && <p role="status">{t(copy === 'copied' ? 'studio/error_boundary/copied' : 'studio/error_boundary/copy_failed')}</p>}
      <details open={copy === 'failed'}>
        <summary>{t('studio/error_boundary/details')}</summary>
        <pre className="error-boundary-details">{details}</pre>
      </details>
    </section>
  );
}

/**
 * Isola um erro de renderização (F1.2, #262): o editor que quebrou mostra o aviso com "Recarregar" e
 * "Copiar detalhes", e o resto do app continua. O documento vive fora do React, então o autosave segue.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  state: State = { error: null, componentStack: '', attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? '' });
    console.error(`[${this.props.scope}]`, error);
  }

  private reload = () => {
    if (this.props.onReload) {
      void this.props.onReload();
      return;
    }
    this.setState((s) => ({ error: null, componentStack: '', attempt: s.attempt + 1 }));
  };

  render(): ReactNode {
    const { error, componentStack, attempt } = this.state;
    if (error) {
      return <Fallback scope={this.props.scope} level={this.props.level ?? 'editor'} details={errorDetails(this.props.scope, error, componentStack)} onReload={this.reload} />;
    }
    return <ErrorBoundaryChildren key={attempt}>{this.props.children}</ErrorBoundaryChildren>;
  }
}

/** Embrulho com `key`: "Recarregar" desmonta e monta os filhos de novo, com estado limpo. */
function ErrorBoundaryChildren({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
