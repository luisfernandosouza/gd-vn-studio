import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useI18n } from '../i18n';
import { MediaContext } from '../media/media-context';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { MenuEditor } from './MenuEditor';

// F4.6 (#311): o canvas mostra a arte do asset, não o nome dele; sem arquivo, volta ao nome.

async function open(locale: 'pt-BR' | 'en', urlFor: (p: string) => string | null) {
  useI18n.setState({ locale });
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  render(
    <MediaContext.Provider value={{ urlFor }}>
      <MenuEditor store={store} initialScreenId="title" />
    </MediaContext.Provider>,
  );
  return store;
}

afterEach(async () => {
  cleanup();
  await closeDocumentSession();
});

describe('Menu Editor: imagens no canvas', () => {
  it('mostra a imagem do asset pelo protocolo local', async () => {
    await open('pt-BR', (p) => `vnpreview://localhost/project/assets/${p}`);
    const logo = screen.getByLabelText('image logo');
    const img = within(logo).getByRole('img');
    expect(img).toHaveAttribute('src', 'vnpreview://localhost/project/assets/ui/logo.png');
    expect(img).toHaveAttribute('alt', 'ui/logo');
  });

  it('se o arquivo não carrega, volta ao nome do asset', async () => {
    await open('pt-BR', (p) => `vnpreview://localhost/project/assets/${p}`);
    const img = within(screen.getByLabelText('image logo')).getByRole('img');
    fireEvent.error(img);
    expect(within(screen.getByLabelText('image logo')).queryByRole('img')).toBeNull();
    expect(within(screen.getByLabelText('image logo')).getByText('ui/logo')).toBeInTheDocument();
  });

  it('sem serviço de mídia mostra o nome do asset', async () => {
    await open('pt-BR', () => null);
    expect(within(screen.getByLabelText('image logo')).getByText('ui/logo')).toBeInTheDocument();
  });
});
