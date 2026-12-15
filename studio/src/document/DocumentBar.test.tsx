import { act, within, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryFs } from '../project-manager/memory-fs';
import { useI18n } from '../i18n';
import { DocumentBar, SaveIndicator } from './DocumentBar';
import { lab } from './label';
import { handleHistoryKey } from './history-keys';
import { createDocumentStore, type DocumentStore } from './store';
import type { LogicalDocument } from './logical-document';

function makeStore(): DocumentStore {
  const doc = { project: { title: 'A' }, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, scenes: {}, locales: {} } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const title = (s: DocumentStore) => (s.getState().doc.project as { title: string }).title;
const key = (init: Partial<KeyboardEvent> & { key: string }, target: Element | null = null) => ({ ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target, preventDefault: () => undefined, ...init });

describe('desfazer e refazer globais (F1.7, #267)', () => {
  afterEach(cleanup);

  it('os botões dizem o que vão desfazer e refazer', () => {
    useI18n.getState().setLocale('pt-BR');
    const store = makeStore();
    render(<DocumentBar store={store} />);
    expect(screen.getByRole('button', { name: 'Desfazer' })).toBeDisabled();
    act(() => {
      store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { label: 'Renomear projeto', autoTest: true });
    });
    expect(screen.getByRole('button', { name: 'Desfazer: Renomear projeto' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer: Renomear projeto' }));
    expect(title(store)).toBe('A');
    expect(screen.getByRole('button', { name: 'Refazer: Renomear projeto' })).toBeEnabled();
    useI18n.getState().setLocale('en');
  });

  it('Ctrl+Z, ⌘Z, Ctrl+Shift+Z, ⌘⇧Z e Ctrl+Y valem em qualquer foco, inclusive campos de texto', () => {
    const store = makeStore();
    const input = document.createElement('input');
    store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { autoTest: true });
    expect(handleHistoryKey(key({ key: 'z', ctrlKey: true }, input), store)).toBe(true);
    expect(title(store)).toBe('A');
    expect(handleHistoryKey(key({ key: 'Z', metaKey: true, shiftKey: true }, input), store)).toBe(true);
    expect(title(store)).toBe('B');
    expect(handleHistoryKey(key({ key: 'z', metaKey: true }), store)).toBe(true);
    expect(handleHistoryKey(key({ key: 'y', ctrlKey: true }), store)).toBe(true);
    expect(title(store)).toBe('B');
    expect(handleHistoryKey(key({ key: 'z' }), store)).toBe(false);
    expect(handleHistoryKey(key({ key: 'z', ctrlKey: true, altKey: true }), store)).toBe(false);
  });

  it('um campo com data-native-undo fica com o desfazer próprio', () => {
    const store = makeStore();
    store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { autoTest: true });
    const area = document.createElement('textarea');
    area.setAttribute('data-native-undo', '');
    expect(handleHistoryKey(key({ key: 'z', ctrlKey: true }, area), store)).toBe(false);
    expect(title(store)).toBe('B');
  });

  it('a barra liga o atalho na janela', () => {
    const store = makeStore();
    render(<DocumentBar store={store} />);
    act(() => {
      store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { autoTest: true });
    });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(title(store)).toBe('A');
  });
});

describe('painel do histórico de desfazer (F5.10, #324)', () => {
  afterEach(cleanup);

  it('lista as ações e voltar ou avançar até uma delas desfaz e refaz na ordem', () => {
    useI18n.getState().setLocale('en');
    const store = makeStore();
    render(<DocumentBar store={store} />);
    act(() => {
      for (const [i, v] of ['B', 'C', 'D'].entries()) store.applyEdit([{ op: 'replace', path: '/project/title', value: v }], { autoTest: true, label: `Passo ${i + 1}` });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Action history' }));
    const panel = screen.getByRole('region', { name: 'Action history' });
    const items = () => [...panel.querySelectorAll('li')].map((li) => `${li.getAttribute('data-state')}:${li.textContent}`);
    expect(items()).toEqual(['current:Passo 3', 'done:Passo 2', 'done:Passo 1']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Passo 1' }));
    expect(title(store)).toBe('B');
    expect(items()).toEqual(['undone:Passo 3', 'undone:Passo 2', 'current:Passo 1']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Passo 3' }));
    expect(title(store)).toBe('D');
    expect(items()).toEqual(['current:Passo 3', 'done:Passo 2', 'done:Passo 1']);
  });

  it('mostra os rótulos traduzidos e os retraduz ao trocar o idioma da interface (#288)', () => {
    useI18n.getState().setLocale('pt-BR');
    const store = makeStore();
    render(<DocumentBar store={store} />);
    act(() => {
      store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { autoTest: true, label: lab('create_scene') });
      store.applyEdit([{ op: 'replace', path: '/project/title', value: 'C' }], { autoTest: true, label: lab('gallery_section_on', { section: lab('gallery_section_music') }) });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Histórico de ações' }));
    const panel = screen.getByRole('region', { name: 'Histórico de ações' });
    const items = () => [...panel.querySelectorAll('li')].map((li) => li.textContent);
    expect(items()).toEqual(['Ligar a seção Músicas da galeria', 'Criar cena']);
    act(() => useI18n.getState().setLocale('en'));
    expect(items()).toEqual(['Turn on the Music section of the gallery', 'Create scene']);
    // desfeita, a ação continua traduzida (parte "refazer" da lista)
    fireEvent.click(within(screen.getByRole('region', { name: 'Action history' })).getByRole('button', { name: 'Create scene' }));
    expect(items()).toEqual(['Turn on the Music section of the gallery', 'Create scene']);
    expect(screen.getByRole('button', { name: 'Redo: Turn on the Music section of the gallery' })).toBeEnabled();
  });

  it('sem ações, diz que está vazio', () => {
    useI18n.getState().setLocale('en');
    render(<DocumentBar store={makeStore()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Action history' }));
    expect(screen.getByText('No actions yet.')).toBeVisible();
  });
});

describe('indicador de salvamento (F1.8, #268)', () => {
  afterEach(cleanup);

  it('mostra salvando, salvo, e o erro com "Tentar de novo" que grava na hora', async () => {
    useI18n.getState().setLocale('pt-BR');
    const fs = new MemoryFs();
    const doc = { project: { title: 'A' }, variables: {}, assets: {}, theme: {}, plugins: {}, ui: {}, sets: {}, characters: {}, chapters: {}, scenes: {}, locales: {} } as unknown as LogicalDocument;
    const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
    const store = createDocumentStore({ fs, root: '/p', doc, disk, saveDelayMs: 1e9, retryDelayMs: 1e9 });
    render(
      <>
        <DocumentBar store={store} />
        <SaveIndicator store={store} />
      </>,
    );
    expect(screen.getByRole('status').textContent).toBe('Tudo salvo');
    const realWrite = fs.writeText.bind(fs);
    fs.writeText = async () => {
      throw new Error('disco cheio');
    };
    act(() => {
      store.applyEdit([{ op: 'replace', path: '/project/title', value: 'B' }], { autoTest: true });
    });
    expect(screen.getByRole('status').textContent).toBe('Salvando…');
    await act(async () => {
      await store.flush();
    });
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível salvar: disco cheio.');
    fs.writeText = realWrite;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Tudo salvo')).toBeInTheDocument();
    expect(fs.files.get('/p/project.json')).toContain('"B"');
    useI18n.getState().setLocale('en');
  });
});
