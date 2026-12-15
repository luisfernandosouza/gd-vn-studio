import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useI18n } from '../i18n';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { OpenProjectSummary } from '../project-manager/OpenProject';
import { useProjectSession } from '../project-manager/session';
import { App } from '../App';
import { CommandPalette } from './CommandPalette';
import { allCommands } from './palette-registry';
import { filterCommands, type PaletteCommand } from './palette-filter';

useI18n.setState({ locale: 'en' });

const cmd = (id: string, label: string, run = () => undefined): PaletteCommand => ({ id, label, group: 'Go to', run });

describe('filtro da paleta (F5.9, #323)', () => {
  const all = [cmd('a', 'Variáveis'), cmd('b', 'Cena do Café'), cmd('c', 'Personagens')];
  it('ignora acento e maiúsculas, exige todas as palavras e põe o que começa pelo texto primeiro', () => {
    expect(filterCommands(all, 'variaveis').map((c) => c.id)).toEqual(['a']);
    expect(filterCommands(all, 'cafe cena').map((c) => c.id)).toEqual(['b']);
    expect(filterCommands([cmd('x', 'Abrir cena'), cmd('y', 'Cena 1')], 'cena').map((c) => c.id)).toEqual(['y', 'x']);
    expect(filterCommands(all, '')).toHaveLength(3);
    expect(filterCommands(all, 'zzz')).toEqual([]);
  });
});

describe('paleta de comandos (F5.9, #323)', () => {
  afterEach(() => {
    cleanup();
  });

  it('Ctrl+K abre, ↓ + Enter executa e fecha, Esc fecha devolvendo o foco', () => {
    const run = vi.fn();
    render(
      <>
        <button>antes</button>
        <CommandPalette getCommands={() => [cmd('a', 'Alpha'), cmd('b', 'Beta', run)]} />
      </>,
    );
    const before = screen.getByRole('button', { name: 'antes' });
    before.focus();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const box = screen.getByRole('combobox', { name: 'Type a command or a scene name' });
    expect(box).toHaveAttribute('aria-activedescendant');
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    fireEvent.change(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { target: { value: 'zzz' } });
    expect(screen.getByRole('status')).toHaveTextContent('Nothing found.');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('no projeto aberto: oferece as abas e as cenas, e escolher uma aba troca o editor', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/p', title: 'Café', defaultLocale: 'pt-BR' });
    const opened = await openProject(fs, '/p');
    if (opened.status !== 'opened') throw new Error('não abriu');
    useProjectSession.setState({ current: opened.project });
    await openDocumentSession(fs, opened.project);
    render(
      <>
        <CommandPalette getCommands={allCommands} />
        <OpenProjectSummary />
      </>,
    );
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.change(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { target: { value: 'variab' } });
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Enter' });
    expect(screen.getByRole('tab', { name: /Variables/ })).toHaveAttribute('aria-selected', 'true');
    // Problemas e Preview sempre abrem (não alternam): escolher duas vezes deixa o painel aberto
    for (let i = 0; i < 2; i++) {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      fireEvent.change(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { target: { value: 'problems' } });
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Enter' });
      expect(screen.getByRole('button', { name: /Problems/ })).toHaveAttribute('aria-pressed', 'true');
    }
    act(() => undefined);
    await closeDocumentSession();
    useProjectSession.setState({ current: null });
  });

  it('as ações do menu do app (Preferências, Fechar projeto) também estão na paleta', async () => {
    const fs = new MemoryFs();
    await createProject(fs, { root: '/p', title: 'Café', defaultLocale: 'pt-BR' });
    const opened = await openProject(fs, '/p');
    if (opened.status !== 'opened') throw new Error('não abriu');
    useProjectSession.setState({ current: opened.project });
    await openDocumentSession(fs, opened.project);
    render(<App io={{ fs, pickFolder: async () => null }} />);
    const ask = (text: string): void => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      fireEvent.change(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { target: { value: text } });
    };
    ask('preferences');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Enter' });
    ask('back');
    expect(screen.getAllByRole('option').some((o) => /Back/.test(o.textContent ?? ''))).toBe(true);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Enter' });
    ask('close project');
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Type a command or a scene name' }), { key: 'Enter' });
    expect(await screen.findByRole('form', { name: 'New project' })).toBeInTheDocument();
    await closeDocumentSession();
    useProjectSession.setState({ current: null });
  });
});
