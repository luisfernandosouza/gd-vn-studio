import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { ConflictDialog } from './ConflictDialog';
import { loadLogicalDocument } from './logical-document';
import { createDocumentStore } from './store';

afterEach(cleanup);

it('pergunta qual versão fica e, com a do disco, recarrega o projeto', async () => {
  const fs = new MemoryFs();
  const { root } = await createProject(fs, { root: '/jogo', title: 'Jogo', defaultLocale: 'pt-BR' });
  const opened = await openProject(fs, root);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const store = createDocumentStore({ fs, root, ...(await loadLogicalDocument(fs, opened.project)), saveDelayMs: 1e9 });
  const reload = vi.fn(async () => undefined);
  render(<ConflictDialog store={store} fs={fs} root={root} reload={reload} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  const path = `${root}/project.json`;
  fs.files.set(path, fs.files.get(path)!.replace('Jogo', 'De fora'));
  store.applyEdit([{ op: 'replace', path: '/project/title', value: 'Daqui' }], { autoTest: true });
  await store.flush();
  expect(await screen.findByRole('dialog', { name: 'Files changed outside the Studio' })).toHaveTextContent('project.json');
  fireEvent.click(screen.getByRole('button', { name: 'Use the version on disk' }));
  await waitFor(() => expect(reload).toHaveBeenCalledWith(fs, root));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fs.files.get(path)).toContain('De fora');
});
