import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18n } from '../i18n';
import { ErrorBoundary } from './ErrorBoundary';
import { errorDetails } from './error-details';

let broken = true;
function Fragile() {
  if (broken) throw new Error('nó sem tipo');
  return <p>editor ok</p>;
}

function Sibling() {
  const [n, setN] = useState(0);
  return (
    <button type="button" onClick={() => setN(n + 1)}>
      cliques {n}
    </button>
  );
}

describe('ErrorBoundary (F1.2, #262)', () => {
  afterEach(() => {
    cleanup();
    broken = true;
    vi.restoreAllMocks();
  });

  it('um editor que quebra mostra o aviso e o resto do app continua funcionando', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18n.getState().setLocale('pt-BR');
    render(
      <>
        <ErrorBoundary scope="Editor de cenas">
          <Fragile />
        </ErrorBoundary>
        <Sibling />
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Editor de cenas parou por causa de um erro.');
    fireEvent.click(screen.getByText('cliques 0'));
    expect(screen.getByText('cliques 1')).toBeTruthy();
  });

  it('"Recarregar este editor" monta o editor de novo', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18n.getState().setLocale('pt-BR');
    render(
      <ErrorBoundary scope="Personagens">
        <Fragile />
      </ErrorBoundary>,
    );
    broken = false;
    fireEvent.click(screen.getByText('Recarregar este editor'));
    expect(screen.getByText('editor ok')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Copiar detalhes" copia a mensagem, a pilha e o editor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18n.getState().setLocale('pt-BR');
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <ErrorBoundary scope="Variáveis">
        <Fragile />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByText('Copiar detalhes'));
    expect(await screen.findByText('Detalhes copiados. Cole no relato do defeito.')).toBeTruthy();
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).toContain('Visual Novel Studio — Variáveis');
    expect(copied).toContain('Error: nó sem tipo');
  });

  it('na raiz, "Recarregar o Studio" chama a recarga dada', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18n.getState().setLocale('pt-BR');
    const onReload = vi.fn();
    render(
      <ErrorBoundary scope="Visual Novel Studio" level="app" onReload={onReload}>
        <Fragile />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByText('Recarregar o Studio'));
    expect(onReload).toHaveBeenCalledOnce();
  });

  it('os detalhes não dependem do React para serem montados', () => {
    const text = errorDetails('Plugins', new TypeError('x is undefined'), '\n    at Plugins');
    expect(text).toContain('TypeError: x is undefined');
    expect(text).toContain('Component stack:');
  });
});
