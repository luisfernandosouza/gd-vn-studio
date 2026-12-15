// Harness de verificação (F6.4/F6.5): monta o Studio num navegador comum, sem Tauri, com um projeto em memória.
// Serve só para conferir layout e acessibilidade em Chromium (scripts/audit-ui.mjs). Não entra no build do app.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App';
import { MemoryFs } from '../src/project-manager/memory-fs';
import { createProject } from '../src/project-manager/create';
import { openProject } from '../src/project-manager/open';
import { openDocumentSession } from '../src/document/session';
import { useProjectSession } from '../src/project-manager/session';
import '../src/styles.css';

const params = new URLSearchParams(window.location.search);
const fs = new MemoryFs();
const io = { fs, pickFolder: async () => '/demo' };

async function boot() {
  if (params.get('screen') === 'project') {
    await createProject(fs, { root: '/demo', title: 'Projeto de teste', defaultLocale: 'pt-BR' });
    // Mais conteúdo que o projeto inicial: uma cena longa, com falas compridas, para o layout ter o que cortar.
    const sceneFile = [...fs.files.keys()].find((f) => f.startsWith('/demo/scenes/'));
    if (sceneFile) {
      const scene = JSON.parse(fs.files.get(sceneFile)!) as { nodes: unknown[] };
      const lines = Array.from({ length: 60 }, (_, i) => ({
        id: `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
        type: 'line',
        text: `Fala ${i + 1}: um texto bem comprido para conferir a quebra de linha e o corte em janelas estreitas, sem nenhum espaço de sobra.`,
      }));
      scene.nodes = [...lines, ...scene.nodes.slice(-1)];
      fs.files.set(sceneFile, JSON.stringify(scene, null, 2));
    }
    const opened = await openProject(fs, '/demo');
    if (opened.status !== 'opened') throw new Error('projeto não abriu');
    useProjectSession.getState().setCurrent(opened.project);
    await openDocumentSession(fs, opened.project);
  }
  const root = document.getElementById('root');
  if (!root) throw new Error('#root');
  createRoot(root).render(
    <StrictMode>
      <App io={io} />
    </StrictMode>,
  );
}
void boot();
