import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useI18n } from '../i18n';
import { PasswordDialog } from './PasswordDialog';
import { askPassword } from './savekey';

afterEach(cleanup);

describe('senha do .vnkey', () => {
  it('ao exportar pede duas vezes, com mínimo de 8 caracteres', async () => {
    useI18n.setState({ locale: 'pt-BR' });
    render(<PasswordDialog />);
    let result: string | null | undefined;
    act(() => void askPassword('export').then((p) => (result = p)));
    const ok = await screen.findByRole('button', { name: 'Continuar' });
    expect(ok).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'curta' } });
    expect(screen.getByRole('alert').textContent).toMatch(/pelo menos 8/);
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'senha-forte-1' } });
    fireEvent.change(screen.getByLabelText('Repita a senha'), { target: { value: 'outra-coisa-1' } });
    expect(screen.getByRole('alert').textContent).toMatch(/não são iguais/);
    fireEvent.change(screen.getByLabelText('Repita a senha'), { target: { value: 'senha-forte-1' } });
    await act(async () => void fireEvent.click(ok));
    expect(result).toBe('senha-forte-1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ao importar pede uma vez, e cancelar devolve null', async () => {
    useI18n.setState({ locale: 'en' });
    render(<PasswordDialog />);
    let result: string | null | undefined;
    act(() => void askPassword('import').then((p) => (result = p)));
    await screen.findByLabelText('Password');
    expect(screen.queryByLabelText('Repeat the password')).toBeNull();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(result).toBeNull();
  });
});
