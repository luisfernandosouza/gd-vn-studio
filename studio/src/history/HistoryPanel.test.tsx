import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocumentStore, loadLogicalDocument } from '../document';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import type { GitClient } from './git';
import { HistoryPanel } from './HistoryPanel';
import { listPoints } from './points';

afterEach(cleanup);

async function setup(git?: GitClient | null) {
  const fs = new MemoryFs();
  const created = await createProject(fs, { root: '/p/jogo', title: 'Meu jogo', defaultLocale: 'pt-BR' });
  const opened = await openProject(fs, created.root);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, opened.project);
  const store = createDocumentStore({ fs, root: created.root, doc, disk });
  const reload = vi.fn(async () => undefined);
  render(<HistoryPanel fs={fs} root={created.root} store={store} git={git ?? null} reload={reload} />);
  return { fs, root: created.root, store, reload };
}

const fakeGit = (over: Partial<GitClient> = {}): GitClient => ({
  isRepo: async () => true,
  hasUpstream: async () => true,
  commit: vi.fn(async () => 'abc'),
  push: vi.fn(async () => undefined),
  receive: vi.fn(async () => ({ status: 'up-to-date' as const })),
  pendingConflicts: async () => [],
  resolve: vi.fn(async () => undefined),
  finishReceive: vi.fn(async () => undefined),
  abortReceive: vi.fn(async () => undefined),
  ...over,
});

describe('HistoryPanel', () => {
  it('cria um ponto nomeado, lista, restaura (outro ponto) e recarrega o documento', async () => {
    const { fs, root, reload } = await setup();
    expect(await screen.findByText('No versions yet.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name this version'), { target: { value: 'Versão enviada para revisão' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save named version' }));
    await screen.findByText('Versão enviada para revisão');
    expect(screen.getByRole('status').textContent).toContain('Versão enviada para revisão');
    // sem Git, nada de Git na tela
    expect(screen.queryByText('Git')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Restore the version from/ }));
    await waitFor(() => expect(reload).toHaveBeenCalledWith(fs, root));
    await waitFor(async () => expect((await listPoints(fs, root)).some((p) => p.kind === 'restore')).toBe(true));
  });

  it('com Git: ponto nomeado vira commit; Enviar e Receber aparecem', async () => {
    const git = fakeGit();
    await setup(git);
    await screen.findByRole('button', { name: 'Send' });
    fireEvent.change(screen.getByLabelText('Name this version'), { target: { value: 'v1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save named version' }));
    await waitFor(() => expect(git.commit).toHaveBeenCalledWith('v1'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(git.push).toHaveBeenCalled());
    await screen.findByText('Changes sent.');
  });

  it('conflito por entidade: escolhe o lado de cada item e conclui', async () => {
    const git = fakeGit({
      receive: vi.fn(async () => ({
        status: 'conflicts' as const,
        conflicts: [
          { path: 'scenes/ch01/praia.json', kind: 'scene' as const, label: 'Praia' },
          { path: 'characters/alice.json', kind: 'character' as const, label: 'Alice' },
        ],
      })),
    });
    const { reload } = await setup(git);
    fireEvent.click(await screen.findByRole('button', { name: 'Receive' }));
    await screen.findByText('Praia', { selector: 'strong' });
    fireEvent.click(screen.getAllByLabelText('Keep theirs')[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(git.finishReceive).toHaveBeenCalled());
    expect(git.resolve).toHaveBeenCalledWith('scenes/ch01/praia.json', 'theirs');
    expect(git.resolve).toHaveBeenCalledWith('characters/alice.json', 'mine');
    expect(reload).toHaveBeenCalled();
  });
});
