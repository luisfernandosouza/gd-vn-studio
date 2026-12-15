import { create } from 'zustand';
import type { ProjectFs } from '../project-manager/fs';
import type { OpenedProject } from '../project-manager/open';
import { applyRetention, tryCreateAutoPoint } from '../history/points';
import { loadLogicalDocument } from './logical-document';
import { createValidationController } from '../validation/controller';
import { nativePluginIo } from '../plugin-manager/native-io';
import { useValidationSession } from '../validation/session';
import { createDocumentStore, type DocumentStore } from './store';

/** O documento do projeto aberto (modelo em memória, undo/redo e autosave). `null` sem projeto aberto. */
export const useDocumentSession = create<{ store: DocumentStore | null }>(() => ({ store: null }));

/** Carrega o documento lógico do projeto recém-aberto e o publica para os editores. */
export async function openDocumentSession(fs: ProjectFs, project: OpenedProject): Promise<DocumentStore> {
  await closeDocumentSession();
  const { doc, disk, recovered } = await loadLogicalDocument(fs, project);
  // Ponto automático a cada sessão (Req §8); depois de uma recuperação, o estado refeito vira o ponto.
  await tryCreateAutoPoint(fs, project.root, recovered ? 'recovery' : 'session');
  await applyRetention(fs, project.root).catch(() => undefined);
  const validation = createValidationController({ fs, root: project.root, manifestIo: await nativePluginIo(fs) });
  const store = createDocumentStore({ fs, root: project.root, doc, disk, guard: validation.guard });
  useDocumentSession.setState({ store });
  useValidationSession.setState({ controller: validation });
  validation.attach(store);
  return store;
}

/** Grava o que estiver pendente e solta o documento. */
export async function closeDocumentSession(): Promise<void> {
  const { store } = useDocumentSession.getState();
  useDocumentSession.setState({ store: null });
  useValidationSession.getState().controller?.dispose();
  useValidationSession.setState({ controller: null });
  await store?.dispose();
}
