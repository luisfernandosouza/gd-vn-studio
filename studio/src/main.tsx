import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { flushPending } from './document/close-guard';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { installGlobalErrorLog } from './ui/error-log';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Elemento #root não encontrado em index.html');

// Erro fora dos editores (F1.2): grava o pendente antes de recarregar a interface.
const reloadStudio = async () => {
  await flushPending();
  window.location.reload();
};

installGlobalErrorLog();

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary scope="Visual Novel Studio" level="app" onReload={reloadStudio}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
