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
const editorScene = () => (screen.getByRole('textbox', { name: 'Scene title' }) as HTMLInputElement).value;
const menu = (scene: string, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${scene}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

describe('as duas abas são o mesmo sistema', () => {
  it('capítulos e cenas na mesma ordem nas duas', () => {
    tab('Chapters and scenes');
    const chapters = [...document.querySelectorAll('.cm-chapters li button')].map(text);
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect([...document.querySelectorAll('.cm-title')].map(text)).toEqual(['Goes first', 'First made']);
    tab('Scene editor');
    const headings = [...document.querySelectorAll('.se-scene-list h3')].map(text);
    expect(headings).toEqual(chapters.filter((c) => headings.includes(c)));
    expect(headings[0]).toBe('Zero');
    expect([...document.querySelectorAll('.se-scene-list section:last-child .se-scene-row > button:first-child')].map(text)).toEqual(['Goes first', 'First made']);
  });

  it('abrir no Editor leva em um clique; "Ver no capítulo" volta para o mesmo ponto', () => {
    tab('Chapters and scenes');
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open “First made” in the editor' }));
    expect(screen.getByRole('tab', { name: 'Scene editor' })).toHaveAttribute('aria-selected', 'true');
    expect(editorScene()).toBe('First made');
    fireEvent.click(screen.getByRole('button', { name: 'Show in chapter: Alpha' }));
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'First made' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('a cena escolhida acompanha a troca de aba, nos dois sentidos', () => {
    tab('Scene editor');
    expect(editorScene()).toBe('Opening');
    fireEvent.click(screen.getByRole('button', { name: 'Goes first' }));
    tab('Chapters and scenes');
    expect(screen.getByRole('button', { name: 'Goes first' })).toHaveAttribute('aria-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'First made' }));
    tab('Scene editor');
    expect(editorScene()).toBe('First made');
  });

  it('o menu da cena é o mesmo; renomear e duplicar aparecem nas duas', () => {
    tab('Chapters and scenes');
    fireEvent.click(screen.getByRole('button', { name: 'Zero' }));
    menu('Opening', 'Rename');
    const box = screen.getByRole('textbox', { name: 'New scene name' });
    fireEvent.change(box, { target: { value: 'Dawn' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    menu('Dawn', 'Duplicate');
    tab('Scene editor');
    // a cópia é a cena em que o autor estava
    expect(editorScene()).toBe('Dawn (copy)');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Dawn' }));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map(text);
    expect(items).toEqual(expect.arrayContaining(['Show in chapter', 'Rename', 'Duplicate', 'Move to chapter: Alpha', 'Leave without a chapter', 'Delete']));
  });

  it('desfazer feito numa aba vale para a outra', () => {
    tab('Chapters and scenes');
    fireEvent.click(screen.getByRole('button', { name: 'Zero' }));
    menu('Opening', 'Delete');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete scene' }));
    tab('Scene editor');
    expect(screen.queryByRole('button', { name: 'Opening' })).toBeNull();
    act(() => void useDocumentSession.getState().store!.undo());
    expect(screen.getByRole('button', { name: 'Opening' })).toBeVisible();
  });
});
