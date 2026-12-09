import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import type { SheetIo } from './io';
import { TranslationPanel } from './TranslationPanel';
import { decodeXlsx, encodeXlsx } from './xlsx';
import { useI18n } from '../i18n';

// Estas telas são testadas em português (o texto que o autor lê).
useI18n.setState({ locale: 'pt-BR' });

async function setup(io: SheetIo) {
  const fs = new MemoryFs();
  await createProject(fs, { root: '/jogos/verao', title: 'Verão', defaultLocale: 'pt-BR' });
  const opened = await openProject(fs, '/jogos/verao');
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  store.applyEdit([{ op: 'add', path: '/project/locales/-', value: 'en' }], { label: 'idioma' });
  render(<TranslationPanel store={store} io={io} />);
  return store;
}

afterEach(async () => {
  cleanup();
  await closeDocumentSession();
});

describe('TranslationPanel', () => {
  it('exporta, importa a planilha preenchida e mostra o resumo', async () => {
    let saved: { name: string; data: Uint8Array | string } | null = null;
    let picked: Uint8Array | null = null;
    const io: SheetIo = {
      saveSheet: async (name, data) => ((saved = { name, data }), `/tmp/${name}`),
      pickSheet: async () => (picked ? { name: 'volta.xlsx', bytes: picked } : null),
    };
    const store = await setup(io);

    fireEvent.click(screen.getByRole('button', { name: /Exportar para tradução \(XLSX\)/ }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved!.name).toBe('traducao-verao-en.xlsx');
    expect(screen.getAllByRole('status').map((e) => e.textContent).join(' ')).toMatch(/exportadas para \/tmp\/traducao-verao-en\.xlsx/);

    const table = decodeXlsx(saved!.data as Uint8Array).map((r) => [...r]);
    expect(table[0]).toEqual(['chave', 'contexto', 'texto original', 'tradução', 'status', 'source_hash']);
    table[1]![3] = 'Summer';
    picked = encodeXlsx(table);
    fireEvent.click(screen.getByRole('button', { name: /Importar tradução/ }));
    await waitFor(() => expect(screen.getByText(/Resumo da importação em en/)).toBeTruthy());
    expect((store.getState().doc.locales.en!['project/title'] as { text: string }).text).toBe('Summer');
    expect(screen.getByText('Novas').nextSibling?.textContent).toBe('1');
  });

  it('recusa idioma-fonte e tag inválida ao acrescentar idioma', async () => {
    const io: SheetIo = { saveSheet: async () => null, pickSheet: async () => null };
    await setup(io);
    const input = screen.getByLabelText(/acrescente um idioma/i);
    fireEvent.change(input, { target: { value: 'pt-BR' } });
    expect(screen.getByRole('alert').textContent).toMatch(/idioma-fonte/);
    expect((screen.getByRole('button', { name: /Importar tradução/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'português!' } });
    expect(screen.getByRole('alert').textContent).toMatch(/BCP 47/);
    fireEvent.change(input, { target: { value: 'ko' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
