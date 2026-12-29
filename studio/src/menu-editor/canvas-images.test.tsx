import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { demoMemoryFs, PROJECT_ROOT } from '../../preview/testing';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useI18n } from '../i18n';
import { MediaContext } from '../media/media-context';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { MenuEditor } from './MenuEditor';
import { setScreenField } from './model';

// F4.6 (#311): o canvas mostra a arte do asset, não o nome dele; sem arquivo, volta ao nome.

async function open(locale: 'pt-BR' | 'en', urlFor: (p: string) => string | null, screenId = 'title') {
  useI18n.setState({ locale });
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  render(
    <MediaContext.Provider value={{ urlFor }}>
      <MenuEditor store={store} initialScreenId={screenId} />
    </MediaContext.Provider>,
  );
  return store;
}

afterEach(async () => {
  cleanup();
  await closeDocumentSession();
});

describe('Editor de telas: imagens no canvas', () => {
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

  it('as camadas do cenário e a imagem de fundo da tela aparecem atrás dos itens', async () => {
    const url = (p: string) => `vnpreview://localhost/project/assets/${p}`;
    const store = await open('pt-BR', url);
    const canvas = screen.getByTestId('canvas');
    const layers = canvas.querySelectorAll('.me-layer img');
    expect(layers.length).toBeGreaterThan(1);
    // `background` tem prioridade sobre o cenário, como no jogo
    act(() => store.applyEdit(setScreenField.build(store.getState().doc, { screenId: 'title', field: 'background', value: 'bg/sitting_room' }), { label: 'x', autoTest: true }));
    const shown = [...canvas.querySelectorAll('img')].map((i) => i.getAttribute('alt'));
    expect(shown).toContain('bg/sitting_room');
    expect(canvas.querySelectorAll('.me-layer').length).toBeLessThan(layers.length);
  });
});
