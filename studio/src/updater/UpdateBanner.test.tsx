import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18n } from '../i18n';
import { UpdateBanner } from './UpdateBanner';
import type { PendingUpdate, UpdaterApi } from './updater';

function fake(update: PendingUpdate | null): UpdaterApi {
  return { check: vi.fn(async () => update) };
}

describe('UpdateBanner', () => {
  afterEach(cleanup);
  beforeEach(() => useI18n.setState({ locale: 'en' }));

  it('não mostra nada quando não há versão nova', async () => {
    const api = fake(null);
    const { container } = render(<UpdateBanner updater={api} />);
    await waitFor(() => expect(api.check).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('avisa da versão nova sem instalar nada sozinho', async () => {
    const install = vi.fn(async () => {});
    render(<UpdateBanner updater={fake({ version: '1.0.1', install })} />);
    expect(await screen.findByRole('status')).toHaveTextContent('Version 1.0.1 of Visual Novel Studio is available.');
    expect(install).not.toHaveBeenCalled();
  });

  it('"Later" fecha o aviso e não instala', async () => {
    const install = vi.fn(async () => {});
    render(<UpdateBanner updater={fake({ version: '1.0.1', install })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(install).not.toHaveBeenCalled();
  });

  it('"Update now" instala e mostra o progresso', async () => {
    let report: (p: number | null) => void = () => {};
    let finish: () => void = () => {};
    const install = vi.fn(
      (onProgress: (p: number | null) => void) =>
        new Promise<void>((resolve) => {
          report = onProgress;
          finish = resolve;
        }),
    );
    render(<UpdateBanner updater={fake({ version: '1.0.1', install })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(install).toHaveBeenCalledTimes(1);
    act(() => report(40));
    expect(screen.getByRole('status')).toHaveTextContent('Downloading the update… 40%');
    act(() => report(100));
    expect(screen.getByRole('status')).toHaveTextContent('Installing the update');
    await act(async () => finish());
  });

  it('mostra o erro quando a instalação falha e deixa fechar', async () => {
    const install = vi.fn(async () => {
      throw new Error('sem rede');
    });
    render(<UpdateBanner updater={fake({ version: '1.0.1', install })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(await screen.findByText('Could not update the Studio. Try again later.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
