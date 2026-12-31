import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDocumentSession, openDocumentSession } from '../src/document/session';
import { useI18n } from '../src/i18n';
import { setScreenField } from '../src/menu-editor/model';
import { openProject } from '../src/project-manager/open';
import { PreviewPanel } from './PreviewPanel';
import { usePreviewStore } from './store';
import { testFrom } from './test-from';
import { testScreen } from './test-screen';
import { demoMemoryFs, PROJECT_ROOT } from './testing';
import { doubleTransport } from './transport';

// "Testar no jogo" do Editor de telas (UI Spec §9): `preview.show_screen` com o que está no editor.

async function setup(withPanel = true) {
  const fs = demoMemoryFs();
  const opened = await openProject(fs, PROJECT_ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  const store = await openDocumentSession(fs, opened.project);
  const transport = doubleTransport({ helloTimeoutMs: null });
  if (withPanel) render(<PreviewPanel fs={fs} root={PROJECT_ROOT} createTransport={async () => ({ transport, kind: 'double' })} />);
  return { fs, store };
}

beforeEach(() => useI18n.setState({ locale: 'pt-BR' }));
afterEach(async () => {
  cleanup();
  usePreviewStore.setState({ session: null });
  await closeDocumentSession();
});

describe('testScreen', () => {
  it('abre o Preview, grava o que faltava e mostra a tela', async () => {
    const { fs, store } = await setup();
    store.applyEdit(setScreenField.build(store.getState().doc, { screenId: 'title', field: 'focus_start', value: 'btn_quit' }), { label: 'x', autoTest: true });
    let result;
    await act(async () => void (result = await testScreen(store, 'title')));
    expect(result).toEqual({ result: 'shown' });
    expect(JSON.parse(await fs.readText(`${PROJECT_ROOT}/ui/title.json`)).focus_start).toBe('btn_quit');
    await waitFor(() => expect(usePreviewStore.getState().session?.getSnapshot().status).toBe('ready'));
    // com o Preview já aberto, atualiza e mostra outra tela
    await act(async () => void (result = await testScreen(store, 'settings')));
    expect(result).toEqual({ result: 'shown' });
  });

  it('diz o motivo quando o jogo recusa a tela', async () => {
    const { store } = await setup();
    let result;
    await act(async () => void (result = await testScreen(store, 'nao_existe')));
    expect(result).toMatchObject({ result: 'failed', detail: expect.stringContaining('nao_existe') });
  });

  it('sem painel de Preview avisa em vez de esperar para sempre', async () => {
    const { store } = await setup(false);
    expect(await testScreen(store, 'title')).toEqual({ result: 'no_preview' });
  });
});

describe('testFrom com o Preview fechado', () => {
  it('um clique grava, abre o Preview, espera e começa na cena; sem painel, avisa', async () => {
    const { store } = await setup();
    const scene = Object.keys(store.getState().doc.scenes)[0]!;
    let result;
    await act(async () => void (result = await testFrom({ scene }, store)));
    expect(result).toEqual({ result: 'started' });
    expect(usePreviewStore.getState().session?.getSnapshot().runState).toBe('RUNNING');
    cleanup();
    usePreviewStore.setState({ session: null });
    expect(await testFrom({ scene }, store)).toEqual({ result: 'no_preview' });
  });
});
