import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDocumentSession, openDocumentSession, useDocumentSession } from '../document/session';
import { useI18n } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { OpenProjectSummary } from '../project-manager/OpenProject';
import { useProjectSession } from '../project-manager/session';

/** O Editor de cenas e Capítulos e cenas como o autor usa: abas de um mesmo projeto aberto. */
beforeEach(async () => {
  useI18n.setState({ locale: 'en' });
  const fs = new MemoryFs();
  await createProject(fs, { root: '/p', title: 'Jogo', defaultLocale: 'en' });
  const opened = await openProject(fs, '/p');
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  await openDocumentSession(fs, opened.project);
  const { store } = useDocumentSession.getState();
  const end = (id: string) => [{ id, type: 'end', then: 'schedule' }];
  const doc = store!.getState().doc;
  store!.applyEdit(
    [
      // fora da ordem de propósito: `chapters` e `order` é que mandam, não a ordem dos arquivos
      { op: 'add', path: '/chapters/z', value: { id: 'z', title: 'Zero' } },
      { op: 'add', path: '/chapters/a', value: { id: 'a', title: 'Alpha' } },
      { op: 'add', path: '/project/chapters', value: ['z', ...Object.keys(doc.chapters), 'a'] },
      { op: 'add', path: '/scenes/s1', value: { id: 's1', chapter: 'a', title: 'First made', nodes: end('n1') } },
      { op: 'add', path: '/scenes/s2', value: { id: 's2', chapter: 'a', title: 'Goes first', scheduling: { order: 1 }, nodes: end('n2') } },
      { op: 'add', path: '/scenes/s3', value: { id: 's3', chapter: 'z', title: 'Opening', nodes: end('n3') } },
    ] as never,
    { label: 'x' },
  );
  render(<OpenProjectSummary />);
});
afterEach(async () => {
  cleanup();
  useReveal.setState({ target: null });
  useProjectSession.setState({ current: null });
  await closeDocumentSession();
});

const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const text = (el: Element) => el.textContent ?? '';
const row = (title: string) => screen.getByText(title, { selector: '.st-name' }).closest('[role=treeitem]') as HTMLElement;
const editorScene = () => (screen.getByRole('textbox', { name: 'Scene title' }) as HTMLInputElement).value;
const menu = (scene: string, item: string) => {
  fireEvent.click(within(row(scene)).getByRole('button', { name: `Actions for ${scene}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

describe('as duas abas são o mesmo sistema', () => {
  it('capítulos e cenas na mesma ordem nas duas', () => {
    tab('Chapters and scenes');
    const rows = () => [...document.querySelectorAll('[role=treeitem] .st-name')].map(text);
    const inChapters = rows();
    fireEvent.click(row('Alpha'));
    expect([...document.querySelectorAll('.cm-title')].map(text)).toEqual(['Goes first', 'First made']);
    tab('Scene editor');
    expect(rows()).toEqual(inChapters);
    expect(inChapters[0]).toBe('Zero');
    expect(inChapters.slice(-3)).toEqual(['Alpha', 'Goes first', 'First made']);
  });

  it('abrir no Editor leva em um clique; "Ver no capítulo" volta para o mesmo ponto', () => {
    tab('Chapters and scenes');
    fireEvent.click(row('Alpha'));
    fireEvent.click(screen.getByRole('button', { name: 'Open “First made” in the editor' }));
    expect(screen.getByRole('tab', { name: 'Scene editor' })).toHaveAttribute('aria-selected', 'true');
    expect(editorScene()).toBe('First made');
    fireEvent.click(screen.getByRole('button', { name: 'Show in chapter: Alpha' }));
    expect(row('Alpha')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'First made' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('a cena escolhida acompanha a troca de aba, nos dois sentidos', () => {
    tab('Scene editor');
    expect(editorScene()).toBe('Opening');
    fireEvent.click(row('Goes first'));
    tab('Chapters and scenes');
    expect(row('Goes first')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'First made' }));
    tab('Scene editor');
    expect(editorScene()).toBe('First made');
  });

  it('o menu da cena é o mesmo; renomear e duplicar aparecem nas duas', () => {
    tab('Chapters and scenes');
    fireEvent.click(row('Zero'));
    menu('Opening', 'Rename');
    const box = screen.getByRole('textbox', { name: 'New scene name' });
    fireEvent.change(box, { target: { value: 'Dawn' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    menu('Dawn', 'Duplicate');
    tab('Scene editor');
    // a cópia é a cena em que o autor estava
    expect(editorScene()).toBe('Dawn (copy)');
    fireEvent.click(within(row('Dawn')).getByRole('button', { name: 'Actions for Dawn' }));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map(text);
    expect(items).toEqual(expect.arrayContaining(['Show in chapter', 'Rename', 'Duplicate', 'Move to…', 'Delete']));
  });

  it('desfazer feito numa aba vale para a outra', () => {
    tab('Chapters and scenes');
    fireEvent.click(row('Zero'));
    menu('Opening', 'Delete');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete scene' }));
    tab('Scene editor');
    expect(screen.queryByText('Opening', { selector: '.st-name' })).toBeNull();
    act(() => void useDocumentSession.getState().store!.undo());
    expect(row('Opening')).toBeVisible();
  });
});
