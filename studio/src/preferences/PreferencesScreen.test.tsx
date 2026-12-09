import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useI18n } from '../i18n';
import { MemoryFs } from '../project-manager/memory-fs';
import { PreferencesScreen } from './PreferencesScreen';
import { pckTemplatesDir, setPckTemplatesDir } from './prefs';
import { setArgs, type NewSigningProfile, type SigningIo, type SigningProfileEntry } from './signing-io';

beforeEach(() => {
  useI18n.setState({ locale: 'en' });
  setPckTemplatesDir(null);
});
afterEach(cleanup);

function fakeSigning(initial: SigningProfileEntry[] | null) {
  let list = initial;
  const saved: NewSigningProfile[] = [];
  const io: SigningIo = {
    list: async () => list && [...list],
    save: async (p) => {
      saved.push(p);
      list = [...(list ?? []), { name: p.name, platform: p.platform }];
    },
    remove: async (name) => {
      list = (list ?? []).filter((p) => p.name !== name);
    },
  };
  return { io, saved };
}

describe('Preferências da máquina (Req §7.1 passo 4)', () => {
  it('guarda a pasta dos templates com criptografia por máquina e deixa limpar', async () => {
    render(<PreferencesScreen signing={fakeSigning([]).io} pickFolder={async () => '/templates/pck'} />);
    expect(screen.getByText('No folder chosen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }));
    await screen.findByText('/templates/pck');
    expect(pckTemplatesDir()).toBe('/templates/pck');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(pckTemplatesDir()).toBeNull();
  });

  it('troca o idioma da interface', () => {
    render(<PreferencesScreen signing={fakeSigning([]).io} />);
    fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'pt-BR' } });
    expect(useI18n.getState().locale).toBe('pt-BR');
    expect(screen.getByRole('heading', { name: 'Preferências do Studio' })).toBeTruthy();
  });

  it('mostra o espaço do histórico do projeto aberto', async () => {
    const fs = new MemoryFs();
    await fs.writeText('/p/.vnstudio/history/objects/ab/abcdef', 'x'.repeat(2048));
    render(<PreferencesScreen project={{ fs, root: '/p' }} signing={fakeSigning([]).io} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/uses 2\.0 KB/));
  });

  it('sem projeto aberto diz como ver o espaço do histórico', () => {
    render(<PreferencesScreen signing={fakeSigning([]).io} />);
    expect(screen.getByText(/Open a project to see/)).toBeTruthy();
  });

  it('cria, lista e remove perfis de assinatura; a senha só vai no pedido de salvar', async () => {
    const { io, saved } = fakeSigning([]);
    render(<PreferencesScreen signing={io} pickFile={async () => '/c/loja.pfx'} />);
    await screen.findByText('No profiles yet.');
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    expect(screen.getByRole('button', { name: 'Save profile' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Profile name'), { target: { value: 'loja' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose file…' }));
    await waitFor(() => expect((screen.getByLabelText('Certificate file (.pfx)') as HTMLInputElement).value).toBe('/c/loja.pfx'));
    fireEvent.change(screen.getByLabelText('Certificate password'), { target: { value: 'segredo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText('Profile loja saved.');
    expect(saved[0]).toMatchObject({ name: 'loja', platform: 'windows', cert: '/c/loja.pfx', password: 'segredo' });
    await screen.findByText(/loja \(Windows\)/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove loja' }));
    await screen.findByText('Profile loja removed.');
  });

  it('fora do app nativo avisa que só funciona no Studio', async () => {
    render(<PreferencesScreen signing={fakeSigning(null).io} />);
    await screen.findByText('This only works in the Studio app.');
  });
});

describe('argumentos de sign-profile', () => {
  it('não levam senhas na linha de comando', () => {
    const win = setArgs({ name: 'a', platform: 'windows', cert: '/c.pfx', password: 'segredo', timestampUrl: 'http://ts' });
    expect(win).toEqual(['set', 'a', '--platform', 'windows', '--cert', '/c.pfx', '--timestamp-url', 'http://ts']);
    const mac = setArgs({ name: 'm', platform: 'macos', identity: 'Dev ID', appleId: 'a@b.c', teamId: 'T', notaryPassword: 'x' });
    expect(mac.join(' ')).not.toContain('x ');
    expect(mac).toEqual(['set', 'm', '--platform', 'macos', '--identity', 'Dev ID', '--apple-id', 'a@b.c', '--team-id', 'T']);
  });
});
