import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createChapter } from '../chapter-manager/commands';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useI18n } from '../i18n';
import { createProject } from './create';
import { MemoryFs } from './memory-fs';
import { openProject } from './open';
import { OpenProjectSummary } from './OpenProject';
import { useProjectSession } from './session';

useI18n.setState({ locale: 'pt-BR' });

describe('contadores do resumo (F1.3, #263)', () => {
  afterEach(async () => {
    cleanup();
    await closeDocumentSession();
    useProjectSession.setState({ current: null });
  });

  it('contam o documento e mudam na hora ao criar, desfazer e refazer', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/p', title: 'Contas', defaultLocale: 'pt-BR' });
    const opened = await openProject(fs, '/p');
    if (opened.status !== 'opened') throw new Error('não abriu');
    useProjectSession.setState({ current: opened.project });
    const store = await openDocumentSession(fs, opened.project);
    render(<OpenProjectSummary />);
    expect(screen.getByText('Capítulos: 1')).toBeInTheDocument();
    act(() => {
      store.run(createChapter, { id: '019a7a00-0000-7000-8000-0000000000c2', title: 'Capítulo 2' });
    });
    expect(screen.getByText('Capítulos: 2')).toBeInTheDocument();
    act(() => {
      store.undo();
    });
    expect(screen.getByText('Capítulos: 1')).toBeInTheDocument();
    act(() => {
      store.redo();
    });
    expect(screen.getByText('Capítulos: 2')).toBeInTheDocument();
    expect(screen.getByText('Cenas: 1')).toBeInTheDocument();
    act(() => {
      store.applyEdit([{ op: 'add', path: '/assets/bg~1a', value: { type: 'background', path: 'assets/a.png' } }, { op: 'add', path: '/assets/m', value: { type: 'audio_music', path: 'assets/m.ogg' } }], { label: 'assets' });
    });
    expect(screen.getByText('Imagens: 1')).toBeInTheDocument();
  });
});
