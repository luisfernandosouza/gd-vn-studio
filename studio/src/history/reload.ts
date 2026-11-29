import { openDocumentSession } from '../document/session';
import type { ProjectFs } from '../project-manager/fs';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';

/**
 * Relê o projeto do disco e recarrega o documento em memória (depois de restaurar um ponto ou de receber
 * alterações do Git). Quem chama grava o que estiver pendente antes (`store.flush()`).
 */
export async function reloadProjectFromDisk(fs: ProjectFs, root: string): Promise<void> {
  const result = await openProject(fs, root);
  if (result.status !== 'opened') throw new Error('O projeto não pôde ser reaberto depois da mudança.');
  useProjectSession.getState().setCurrent(result.project);
  await openDocumentSession(fs, result.project);
}
