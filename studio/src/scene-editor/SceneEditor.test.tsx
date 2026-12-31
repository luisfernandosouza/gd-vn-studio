import { createStore } from 'zustand/vanilla';
import { useDockRequest } from '../navigation/dock';
import { useValidationSession } from '../validation/session';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { nodeHandles } from './graph';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useI18n } from '../i18n';
import { createDocumentStore, type DocumentStore, type LogicalDocument } from '../document';
import { MemoryFs } from '../project-manager/memory-fs';
import { DocumentBar } from '../document/DocumentBar';
import { SceneEditor } from './SceneEditor';
import { useStreamView } from '../stream-mode/view';
import { usePreviewStore } from '../../preview/store';
import type { PreviewSession } from '../../preview/session';

beforeAll(() => {
  // o React Flow mede o contêiner; o jsdom não tem essas APIs
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
afterEach(() => {
  cleanup();
  useStreamView.setState({ on: false, fields: false });
});

function makeStore(): DocumentStore {
  const doc = {
    project: {}, variables: {}, theme: {}, plugins: {}, ui: {}, locales: {},
    assets: { 'bg/beach': {} }, sets: {}, chapters: { c1: { id: 'c1', title: 'C' } },
    characters: { alice: { id: 'alice', name: 'Alice' } },
    scenes: {
      s1: {
        id: 's1', chapter: 'c1', title: 'Praia',
        nodes: [
          { id: 'n1', type: 'line', speaker: 'alice', text: 'Oi!' },
          { id: 'n2', type: 'choice', prompt: 'E agora?', options: [{ id: 'o1', text: 'Pescar', goto: 'n3' }] },
          { id: 'n3', type: 'end' },
        ],
      },
    },
  } as unknown as LogicalDocument;
  const disk = { entityFiles: new Map(), savedRefs: new Map(), savedTexts: new Map(), localeFiles: new Map(), localeFileList: new Map() };
  return createDocumentStore({ fs: new MemoryFs(), root: '/p', doc, disk, saveDelayMs: 1e9 });
}
const nodes = (s: DocumentStore) => (s.getState().doc.scenes.s1!.nodes as { id: string; type: string; text?: string }[]);

describe('SceneEditor', () => {
  it('mostra a anotação do autor no roteiro e filtra os passos com anotação (F5.11)', () => {
    const store = makeStore();
    store.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/@n2/note', value: 'Rever o tom desta pergunta' }], { label: 'nota', autoTest: true });
    render(<SceneEditor store={store} />);
    expect(screen.getByText('Rever o tom desta pergunta')).toBeVisible();
    expect(document.querySelectorAll('ol.se-script > li')).toHaveLength(3);
    fireEvent.click(screen.getByLabelText('Only steps with a note (1)'));
    expect(document.querySelectorAll('ol.se-script > li')).toHaveLength(1);
    expect(document.querySelector('li[data-node="n2"]')).not.toBeNull();
    fireEvent.click(screen.getByLabelText('Only steps with a note (1)'));
    expect(document.querySelectorAll('ol.se-script > li')).toHaveLength(3);
  });

  it('oferece a versão censurada da pergunta e da opção, e do rótulo, da saída e da legenda (F3.13)', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n2" />);
    const side = within(document.querySelector('.se-side') as HTMLElement);
    // projeto sem modo stream: os campos de censura só aparecem quando o autor pede
    expect(side.queryByLabelText('Censored question')).toBeNull();
    fireEvent.click(side.getByRole('button', { name: 'Show stream mode options' }));
    fireEvent.change(side.getByLabelText('Censored question'), { target: { value: 'O que fazer?' } });
    const item = document.querySelector('[data-item="o1"]') as HTMLElement;
    fireEvent.change(within(item).getByLabelText('Censored text'), { target: { value: 'Abraçar' } });
    const choice = nodes(store)[1] as unknown as { censored_prompt: string; options: { censored_text: string }[] };
    expect(choice.censored_prompt).toBe('O que fazer?');
    expect(choice.options[0]?.censored_text).toBe('Abraçar');
    for (const f of [
      { type: 'audio', extra: { action: 'play', channel: 'sfx' }, label: 'Censored caption' },
      { type: 'interact', extra: { hotspots: [{ id: 'h1', area: { rect: [0, 0, 1, 1] } }] }, label: 'Censored label' },
      { type: 'interact', extra: { hotspots: [] }, label: 'Censored exit label' },
    ]) {
      const s2 = makeStore();
      (s2.getState().doc.scenes.s1!.nodes as unknown[])[1] = { id: 'n2', type: f.type, ...f.extra };
      cleanup();
      render(<SceneEditor store={s2} initialNodeId="n2" />);
      expect(screen.getByLabelText(f.label)).toBeVisible();
    }
  });

  it('volta à cena e ao passo que estavam abertos quando o editor é montado de novo (#402)', () => {
    const store = makeStore();
    const { unmount } = render(<SceneEditor store={store} initialNodeId="n2" />);
    unmount();
    render(<SceneEditor store={store} />);
    expect(document.querySelector('li[data-node="n2"] .se-row')).toHaveAttribute('aria-current', 'true');
  });

  it('escolhe o passo inicial e marca "Start" no roteiro (F3.5)', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n2" />);
    const row = (id: string) => document.querySelector(`li[data-node="${id}"] .se-row`) as HTMLElement;
    expect(within(row('n1')).getByText('Start')).toBeVisible();
    expect(within(row('n2')).queryByText('Start')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start the scene here' }));
    expect((store.getState().doc.scenes.s1 as { start?: string }).start).toBe('n2');
    expect(within(row('n2')).getByText('Start')).toBeVisible();
    expect(within(row('n1')).queryByText('Start')).toBeNull();
    // voltar ao primeiro passo apaga `start` (é o padrão)
    fireEvent.click(row('n1'));
    fireEvent.click(screen.getByRole('button', { name: 'Start the scene here' }));
    expect('start' in store.getState().doc.scenes.s1!).toBe(false);
    expect(within(row('n1')).getByText('Start')).toBeVisible();
  });

  it('o painel direito tem abas Passo, Disponibilidade e Problemas da cena; a Disponibilidade abre o Preview (F3.2)', () => {
    render(<SceneEditor store={makeStore()} initialSceneId="s1" initialNodeId="n1" />);
    const tabs = screen.getAllByRole('tab', { name: /^(Step|Availability|Scene problems)/ });
    expect(tabs.map((x) => x.textContent)).toEqual(['Step', 'Availability', 'Scene problems']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(screen.getByRole('tabpanel')).getAllByLabelText('Text').length).toBeGreaterThan(0);
    fireEvent.click(tabs[1]!);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Open the Preview to see why/)).toBeVisible();
    const before = useDockRequest.getState().seq;
    fireEvent.click(screen.getByRole('button', { name: 'Open Preview' }));
    expect(useDockRequest.getState()).toMatchObject({ dock: 'preview', seq: before + 1 });
    // setas movem entre as abas
    fireEvent.keyDown(tabs[1]!, { key: 'ArrowRight' });
    expect(screen.getAllByRole('tab', { name: /Scene problems/ })[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('No problems found in this scene.')).toBeVisible();
  });

  it('a aba Problemas da cena lista só os da cena aberta e leva ao passo (F3.2)', () => {
    const problems = [
      { key: 'a', severity: 'error', code: 'R001', message: 'Passo sem destino', place: 'o passo 2', detail: '', target: { kind: 'scene', sceneId: 's1', nodeId: 'n2' } },
      { key: 'b', severity: 'warning', code: 'W001', message: 'Outra cena', place: 'x', detail: '', target: { kind: 'scene', sceneId: 'other', nodeId: 'z' } },
    ];
    const controller = { store: createStore(() => ({ status: 'ready', problems, revision: 1, failure: null })) } as never;
    useValidationSession.setState({ controller });
    try {
      render(<SceneEditor store={makeStore()} initialSceneId="s1" initialNodeId="n1" />);
      fireEvent.click(screen.getByRole('tab', { name: 'Scene problems (1)' }));
      expect(screen.getByText('Passo sem destino')).toBeVisible();
      expect(screen.queryByText('Outra cena')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Go there' }));
      expect(screen.getByRole('tab', { name: 'Step' })).toHaveAttribute('aria-selected', 'true');
      expect(document.querySelector('li[data-node="n2"]')).toHaveClass('selected');
    } finally {
      useValidationSession.setState({ controller: null });
    }
  });

  it('o inspetor só grava texto no formato que o schema aceita: Valor e Gravar resposta em (#286)', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { variables?: unknown }).variables = [{ key: 'escolha', name: 'Escolha', type: 'string', default: '' }];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="n2" />);
    const opts = () => (nodes(store)[1] as unknown as { record?: string; options: { value?: string }[] });
    const value = screen.getByLabelText('Value');
    fireEvent.change(value, { target: { value: 'Sim' } });
    expect(opts().options[0]?.value).toBeUndefined();
    expect(screen.getByRole('alert')).toHaveTextContent(/lowercase/);
    fireEvent.change(value, { target: { value: 'sim' } });
    expect(opts().options[0]?.value).toBe('sim');
    fireEvent.change(value, { target: { value: '' } });
    expect(opts().options[0]).not.toHaveProperty('value');
    // "Gravar resposta em" é uma lista das variáveis do projeto pelo nome (F3.4): não se digita mais o nome técnico
    const record = screen.getByLabelText('Record answer in') as HTMLSelectElement;
    expect(record.tagName).toBe('SELECT');
    expect([...record.options].map((o) => o.textContent)).toContain('Escolha');
    fireEvent.change(record, { target: { value: 'scene.escolha' } });
    expect(opts().record).toBe('scene.escolha');
    fireEvent.change(record, { target: { value: '' } });
    expect(opts()).not.toHaveProperty('record');
  });

  it('abre na cena e no passo pedidos por "Ir até lá" (M6-03)', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="n2" />);
    expect(screen.queryByText(/Select a step|Selecione um passo/i)).toBeNull();
    expect(document.querySelector('.se-side')).not.toBeEmptyDOMElement();
    expect(document.querySelector('[data-node="n2"]')).not.toBeNull();
  });

  it('mostra o roteiro, edita a fala na linha e desfaz com Ctrl+Z no próprio campo (F1.7)', () => {
    const store = makeStore();
    render(
      <>
        <DocumentBar store={store} />
        <SceneEditor store={store} />
      </>,
    );
    const row = document.querySelector('[data-node="n1"]') as HTMLElement;
    const text = within(row).getByLabelText('Text');
    fireEvent.change(text, { target: { value: 'Olá!' } });
    expect(nodes(store)[0]?.text).toBe('Olá!');
    expect(screen.getByRole('button', { name: /^Undo: / })).toBeEnabled();
    fireEvent.keyDown(text, { key: 'z', ctrlKey: true });
    expect(nodes(store)[0]?.text).toBe('Oi!');
    fireEvent.keyDown(text, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(nodes(store)[0]?.text).toBe('Olá!');
  });

  it('adiciona um passo de qualquer tipo, remove e move', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    const row = document.querySelector('[data-node="n1"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /Insert step here/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Audio' }));
    expect(nodes(store).map((n) => n.type)).toEqual(['line', 'audio', 'choice', 'end']);
    const audioId = nodes(store)[1]?.id as string;
    // n3 é destino da opção de n2: o fluxo, não o array, dita onde ele aparece, então não há ↑ para ele
    expect(within(document.querySelector('[data-node="n3"]') as HTMLElement).getByRole('button', { name: 'Move up' })).toBeDisabled();
    fireEvent.click(within(document.querySelector(`[data-node="${audioId}"]`) as HTMLElement).getByRole('button', { name: 'Move up' }));
    expect(nodes(store).map((n) => n.id).slice(0, 2)).toEqual([audioId, 'n1']);
    fireEvent.click(within(document.querySelector('[data-node="n3"]') as HTMLElement).getByRole('button', { name: 'Remove' }));
    expect(nodes(store)).toHaveLength(3);
  });

  it('edita opções de escolha no inspetor, com o destino escolhido pelo nome', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    fireEvent.click(document.querySelector('[data-node="n2"] .se-row') as HTMLElement);
    const item = document.querySelector('[data-item="o1"]') as HTMLElement;
    fireEvent.change(within(item).getByLabelText('Text'), { target: { value: 'Nadar' } });
    fireEvent.change(within(item).getByLabelText('Go to'), { target: { value: 'n1' } });
    const opt = (nodes(store)[1] as unknown as { options: { text: string; goto: string }[] }).options[0];
    expect(opt).toMatchObject({ text: 'Nadar', goto: 'n1' });
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    expect((nodes(store)[1] as unknown as { options: unknown[] }).options).toHaveLength(2);
  });

  it('JSON inválido não grava e avisa (campos sem editor próprio)', () => {
    const store = makeStore();
    store.applyEdit([{ op: 'add', path: '/scenes/s1/nodes/-', value: { id: 'n9', type: 'emit', event: 'story.x' } }], { label: 'emit', autoTest: true });
    render(<SceneEditor store={store} />);
    fireEvent.click(document.querySelector('[data-node="n9"] .se-row') as HTMLElement);
    const json = screen.getByLabelText('Payload');
    fireEvent.change(json, { target: { value: '{ nope' } });
    fireEvent.blur(json);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.change(json, { target: { value: '{"a":1}' } });
    fireEvent.blur(json);
    expect((nodes(store).find((n) => n.id === 'n9') as unknown as { payload: unknown }).payload).toEqual({ a: 1 });
  });

  it('cria uma cena nova e troca para a vista de grafo com um cartão por nó', () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    fireEvent.click(screen.getByRole('button', { name: 'New scene' }));
    expect(Object.keys(store.getState().doc.scenes)).toHaveLength(2);
    fireEvent.click(screen.getByRole('treeitem', { name: /^Praia/ }));
    act(() => fireEvent.click(screen.getByRole('tab', { name: 'Graph' })));
    expect(document.querySelectorAll('.se-card')).toHaveLength(3);
  });
});

describe('passo Fim: um só campo "Depois" (F1.4, #264)', () => {
  function endStore(): DocumentStore {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { scenes: Record<string, unknown>; chapters: Record<string, unknown> };
    doc.chapters.c2 = { id: 'c2', title: 'D' };
    doc.scenes.s2 = { id: 's2', chapter: 'c1', title: 'Farol', nodes: [{ id: 'm1', type: 'end' }] };
    doc.scenes.s3 = { id: 's3', chapter: 'c2', title: 'Cidade', nodes: [{ id: 'k1', type: 'end' }] };
    doc.scenes.s4 = { id: 's4', chapter: null, title: 'Sonho', nodes: [{ id: 'g1', type: 'end' }] };
    return store;
  }
  const endNode = (s: DocumentStore) => nodes(s).find((n) => n.id === 'n3') as { then?: unknown };

  it('mostra um só "Depois" e pedir cena grava { scene } do mesmo capítulo, nunca o texto "scene"', () => {
    const store = endStore();
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="n3" />);
    const inspector = document.querySelector('.se-inspector[data-node="n3"]') as HTMLElement;
    expect(within(inspector).getAllByRole('combobox', { name: 'Then' })).toHaveLength(1);
    fireEvent.change(within(inspector).getByRole('combobox', { name: 'Then' }), { target: { value: 'scene' } });
    expect(endNode(store).then).toEqual({ scene: 's2' });
    const target = within(document.querySelector('.se-inspector[data-node="n3"]') as HTMLElement).getByRole('combobox', { name: 'Requested scene' });
    const offered = within(target).getAllByRole('option').map((o) => o.textContent);
    expect(offered).toEqual(['Praia', 'Farol', 'Sonho', 'Create a new scene']);
    fireEvent.change(within(document.querySelector('.se-inspector[data-node="n3"]') as HTMLElement).getByRole('combobox', { name: 'Then' }), { target: { value: 'end_chapter' } });
    expect(endNode(store).then).toBe('end_chapter');
  });

  it('cena global só pede cena global; pedido antigo para outro capítulo aparece marcado, sem ser trocado', () => {
    const store = endStore();
    render(<SceneEditor store={store} initialSceneId="s4" initialNodeId="g1" />);
    const inspector = document.querySelector('.se-inspector[data-node="g1"]') as HTMLElement;
    fireEvent.change(within(inspector).getByRole('combobox', { name: 'Then' }), { target: { value: 'scene' } });
    const scene4 = (store.getState().doc.scenes.s4 as { nodes: { then?: unknown }[] }).nodes[0];
    expect(scene4?.then).toEqual({ scene: 's4' });
    act(() => {
      store.applyEdit([{ op: 'replace', path: '/scenes/s4/nodes/0/then', value: { scene: 's3' } }], { autoTest: true });
    });
    const target = within(document.querySelector('.se-inspector[data-node="g1"]') as HTMLElement).getByRole('combobox', { name: 'Requested scene' }) as HTMLSelectElement;
    expect(target.value).toBe('s3');
    expect(within(target).getAllByRole('option').map((o) => o.textContent)).toEqual(['Sonho', 'Cidade (other chapter: not allowed)', 'Create a new scene']);
  });
});

describe('o passo em edição é o selecionado', () => {
  it('pôr o cursor no texto de uma fala mostra essa fala no inspetor', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n2" />);
    expect(document.querySelector('.se-inspector')).toHaveAttribute('data-node', 'n2');
    fireEvent.focus(within(document.querySelector('li[data-node="n1"]') as HTMLElement).getByLabelText('Text'));
    expect(document.querySelector('.se-inspector')).toHaveAttribute('data-node', 'n1');
  });

  it('o passo inserido fica selecionado, com o cursor na fala', async () => {
    const store = makeStore();
    render(<SceneEditor store={store} />);
    fireEvent.click(within(document.querySelector('li[data-node="n1"]') as HTMLElement).getByRole('button', { name: 'Insert step here' }));
    fireEvent.click(screen.getByRole('option', { name: 'Line' }));
    const made = nodes(store)[1]!;
    expect(made.type).toBe('line');
    expect(document.querySelector('.se-inspector')).toHaveAttribute('data-node', made.id);
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector(`li[data-node="${made.id}"] textarea`)));
  });
});

describe('opção que leva a outra cena', () => {
  const target = () => within(document.querySelector('.se-inspector [data-item="o1"]') as HTMLElement).getByLabelText('Go to') as HTMLSelectElement;
  const all = (s: DocumentStore) => s.getState().doc.scenes as unknown as Record<string, { id: string; title: string; chapter: string; scheduling?: unknown }>;

  it('criar na hora: cena no mesmo capítulo, só quando chamada, com o texto da opção no título; um passo de desfazer', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n2" />);
    fireEvent.change(target(), { target: { value: '__new__' } });
    const made = Object.values(all(store)).find((s) => s.id !== 's1')!;
    expect(made).toMatchObject({ title: 'Pescar', chapter: 'c1', scheduling: { mode: 'manual' } });
    expect(target().selectedOptions[0]!.textContent).toBe('Go to the scene “Pescar”');
    // n3 já era o fim da cena: só entra o "Fim da cena" que pede a cena nova
    expect(nodes(store)).toHaveLength(4);
    expect(nodes(store)[3]).toMatchObject({ type: 'end', then: { scene: made.id } });
    act(() => void store.undo());
    expect(Object.keys(all(store))).toEqual(['s1']);
    expect(nodes(store)).toHaveLength(3);
    expect(target().value).toBe('n3');
  });

  it('voltar para um passo desta cena tira o "Fim da cena" que só servia à ligação', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n2" />);
    fireEvent.change(target(), { target: { value: '__new__' } });
    fireEvent.change(target(), { target: { value: 'n1' } });
    expect(nodes(store).map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
    expect(target().value).toBe('n1');
  });

  it('Fim da cena sem outra cena no capítulo oferece criar uma', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialNodeId="n3" />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new scene' }));
    const made = Object.keys(all(store)).find((id) => id !== 's1');
    expect((nodes(store)[2] as { then?: unknown }).then).toEqual({ scene: made });
  });
});

describe('mover passo no Roteiro (F1.5, #265)', () => {
  it('avisa quando o passo movido sai do fluxo, e Desfazer volta', () => {
    const store = makeStore();
    const scene = store.getState().doc.scenes.s1 as { nodes: unknown[] };
    scene.nodes = [
      { id: 'a', type: 'line', speaker: 'alice', text: 'Antes' },
      { id: 'j', type: 'jump', goto: 'e' },
      { id: 'b', type: 'line', speaker: 'alice', text: 'Esquecida' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} />);
    fireEvent.click(within(document.querySelector('[data-node="a"]') as HTMLElement).getByRole('button', { name: 'Move down' }));
    expect(nodes(store).map((n) => n.id)).toEqual(['j', 'a', 'b', 'e']);
    expect(screen.getByRole('status').textContent).toMatch(/no longer reaches: Line — Alice: Antes/);
    act(() => {
      store.undo();
    });
    expect(nodes(store).map((n) => n.id)).toEqual(['a', 'j', 'b', 'e']);
  });
});

describe('campo JSON nunca descarta texto em silêncio (F1.6, #266)', () => {
  it('JSON inválido fica no campo com o motivo, sobrevive a trocar de passo e só some ao gravar ou descartar', () => {
    const store = makeStore();
    const scene = store.getState().doc.scenes.s1 as { nodes: unknown[] };
    scene.nodes = [
      { id: 'a', type: 'line', speaker: 'alice', text: 'Oi' },
      { id: 'm', type: 'emit', event: 'story.peixe' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="m" />);
    const payload = () => screen.getByRole('textbox', { name: 'Payload' }) as HTMLTextAreaElement;
    fireEvent.change(payload(), { target: { value: '{"peso": 3' } });
    fireEvent.blur(payload());
    expect(screen.getByRole('alert').textContent).toMatch(/^Invalid JSON on line \d+, not saved yet\./);
    expect(nodes(store).find((n) => n.id === 'm')).not.toHaveProperty('payload');
    // troca de passo e volta: o texto continua lá, e o editor avisa que há campo pendente
    fireEvent.click(document.querySelector('[data-node="a"] .se-row') as HTMLElement);
    expect(screen.getByRole('status').textContent).toMatch(/1 field\(s\) with text not saved yet/);
    fireEvent.click(within(screen.getByRole('status')).getByRole('button'));
    expect(payload().value).toBe('{"peso": 3');
    fireEvent.change(payload(), { target: { value: '{"peso": 3}' } });
    fireEvent.blur(payload());
    expect(nodes(store).find((n) => n.id === 'm')).toMatchObject({ payload: { peso: 3 } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(payload(), { target: { value: 'lixo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard my text' }));
    expect(payload().value).toContain('"peso": 3');
  });

  describe('testar a partir daqui (F4.7)', () => {
    function fakeSession(runState: string | null = 'LOADED') {
      const calls: string[] = [];
      const session = {
        client: { onNotification: () => () => undefined },
        subscribe: () => () => undefined,
        getSnapshot: () => ({ status: 'ready', runState, phase: null, scene: null, node: null }),
        stop: async () => void calls.push('stop'),
        start: async (p: unknown) => void calls.push(`start ${JSON.stringify(p)}`),
      } as unknown as PreviewSession;
      usePreviewStore.setState({ session });
      return calls;
    }
    afterEach(() => usePreviewStore.setState({ session: null }));

    it('F5 e o botão começam o Preview na cena; Shift+F5 e o botão do passo, no nó selecionado', async () => {
      const calls = fakeSession();
      render(<SceneEditor store={makeStore()} initialSceneId="s1" />);
      expect(screen.getByRole('button', { name: 'Test from this step' })).toBeDisabled();
      fireEvent.keyDown(window, { key: 'F5' });
      await waitFor(() => expect(calls).toEqual(['start {"scene":"s1"}']));
      fireEvent.click(document.querySelector('[data-node="n1"] .se-row') as HTMLElement);
      expect(screen.getByRole('button', { name: 'Test from this step' })).toBeEnabled();
      fireEvent.keyDown(window, { key: 'F5', shiftKey: true });
      await waitFor(() => expect(calls).toHaveLength(2));
      expect(calls[1]).toBe('start {"scene":"s1","node":"n1"}');
      fireEvent.click(screen.getByRole('button', { name: 'Test from this step' }));
      await waitFor(() => expect(calls).toHaveLength(3));
    });

    it('com um jogo em andamento, para antes de começar de novo', async () => {
      const calls = fakeSession('RUNNING');
      render(<SceneEditor store={makeStore()} initialSceneId="s1" />);
      fireEvent.click(screen.getByRole('button', { name: 'Test from this scene' }));
      await waitFor(() => expect(calls).toEqual(['stop', 'start {"scene":"s1"}']));
    });

    it('sem Preview aberto, explica o que fazer', async () => {
      render(<SceneEditor store={makeStore()} initialSceneId="s1" />);
      fireEvent.keyDown(window, { key: 'F5' });
      expect(await screen.findByRole('status')).toHaveTextContent('Open the Preview first');
    });
  });
});

describe('Roteiro na ordem do fluxo (F3.9, #301)', () => {
  it('recua os ramos, põe a junção depois deles e marca "vindo de" e os passos inalcançáveis', () => {
    const store = makeStore();
    const scene = store.getState().doc.scenes.s1 as { nodes: unknown[] };
    scene.nodes = [
      { id: 'q', type: 'choice', options: [{ id: 'o1', text: 'Sim', goto: 'x' }, { id: 'o2', text: 'Não', goto: 'y' }] },
      { id: 'j', type: 'line', text: 'junção', next: 'e' },
      { id: 'x', type: 'line', text: 'ramo sim', next: 'j' },
      { id: 'y', type: 'line', text: 'ramo não', next: 'j' },
      { id: 'e', type: 'end' },
      { id: 'o', type: 'line', text: 'órfão' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    const items = [...document.querySelectorAll('.se-script > li')].map((li) => `${li.getAttribute('data-depth')}:${li.getAttribute('data-node')}`);
    expect(items).toEqual(['0:q', '1:x', '1:y', '0:j', '0:e', '0:o']);
    expect(document.querySelector('[data-node="x"] .se-via')?.textContent).toBe('↳ Sim');
    expect(document.querySelector('[data-node="j"] .se-came-from')?.textContent).toMatch(/^Coming from: .+, .+$/);
    expect(document.querySelector('[data-node="o"] .se-unreachable-badge')).not.toBeNull();
    // mover continua sendo pela ordem do array: o passo "o" sobe uma posição no array
    expect(nodes(store).map((n) => n.id)).toEqual(['q', 'j', 'x', 'y', 'e', 'o']);
  });
});

describe('mover no Roteiro guiado pelo fluxo (F3.9, #301)', () => {
  const shown = () => [...document.querySelectorAll('.se-script > li')].map((li) => li.getAttribute('data-node'));
  it('onde o fluxo segue o array, ↑/↓ movem e a ordem mostrada muda junto', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'a', type: 'line', text: 'um' },
      { id: 'b', type: 'line', text: 'dois' },
      { id: 'c', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    const up = (id: string) => within(document.querySelector(`[data-node="${id}"] .se-row`) as HTMLElement).getByRole('button', { name: 'Move up' });
    fireEvent.click(up('b'));
    expect(nodes(store).map((n) => n.id)).toEqual(['b', 'a', 'c']);
    expect(shown()).toEqual(['b', 'a', 'c']);
  });

  it('onde o destino vem de uma opção ou de "next", os botões ficam desligados (mover não mudaria o que se vê)', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'q', type: 'choice', options: [{ id: 'o1', text: 'Sim', goto: 'x' }, { id: 'o2', text: 'Não', goto: 'y' }] },
      { id: 'j', type: 'line', text: 'junção', next: 'e' },
      { id: 'x', type: 'line', text: 'ramo sim', next: 'j' },
      { id: 'y', type: 'line', text: 'ramo não', next: 'j' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    const btn = (id: string, name: string) => within(document.querySelector(`[data-node="${id}"] .se-row`) as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
    for (const id of ['x', 'y', 'j']) {
      expect(btn(id, 'Move up').disabled, `${id} up`).toBe(true);
      expect(btn(id, 'Move down').disabled, `${id} down`).toBe(true);
    }
  });
});

describe('teclado no Roteiro (F3.10, #302)', () => {
  const textarea = (id: string) => document.querySelector(`.se-script [data-node="${id}"] .se-inline textarea`) as HTMLTextAreaElement;
  const rowOf = (id: string) => document.querySelector(`.se-script [data-node="${id}"] .se-row`) as HTMLElement;
  const lines = (store: DocumentStore) => nodes(store).filter((n) => n.type === 'line');

  it('escreve 10 falas só com o teclado: Enter cria a seguinte e leva o foco para ela', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [{ id: 'l1', type: 'line', text: '' }, { id: 'e', type: 'end' }];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    let field = textarea('l1');
    field.focus();
    for (let k = 1; k <= 10; k++) {
      expect(document.activeElement).toBe(field);
      fireEvent.change(field, { target: { value: `fala ${k}` } });
      if (k < 10) {
        fireEvent.keyDown(field, { key: 'Enter' });
        field = textarea(nodes(store).filter((n) => n.type === 'line')[k]!.id);
      }
    }
    expect(lines(store).map((n) => n.text)).toEqual(Array.from({ length: 10 }, (_, k) => `fala ${k + 1}`));
    expect(nodes(store).at(-1)?.type).toBe('end');
  });

  it('Shift+Enter não cria fala, e Tab troca a personagem (volta com Shift+Tab)', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" />);
    const field = textarea('n1');
    fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(nodes(store)).toHaveLength(3);
    const speaker = () => (nodes(store)[0] as { speaker?: string }).speaker;
    expect(speaker()).toBe('alice');
    fireEvent.keyDown(field, { key: 'Tab' }); // alice → sem personagem (ciclo: nenhuma, alice)
    expect(speaker()).toBeUndefined();
    fireEvent.keyDown(field, { key: 'Tab' });
    expect(speaker()).toBe('alice');
    fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
    expect(speaker()).toBeUndefined();
  });

  it('a linha é focável; setas navegam, Alt+↑/↓ movem e Delete apaga', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'a', type: 'line', text: 'um' },
      { id: 'b', type: 'line', text: 'dois' },
      { id: 'c', type: 'line', text: 'três' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    expect(rowOf('a').tabIndex).toBe(0);
    expect(rowOf('b').tabIndex).toBe(-1);
    rowOf('a').focus();
    fireEvent.keyDown(rowOf('a'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rowOf('b'));
    fireEvent.keyDown(rowOf('b'), { key: 'ArrowDown', altKey: true });
    expect(nodes(store).map((n) => n.id)).toEqual(['a', 'c', 'b', 'e']);
    expect(document.activeElement).toBe(rowOf('b'));
    fireEvent.keyDown(rowOf('b'), { key: 'ArrowUp', altKey: true });
    expect(nodes(store).map((n) => n.id)).toEqual(['a', 'b', 'c', 'e']);
    fireEvent.keyDown(rowOf('b'), { key: 'Delete' });
    expect(nodes(store).map((n) => n.id)).toEqual(['a', 'c', 'e']);
    expect(document.activeElement).toBe(rowOf('c'));
    // Delete dentro do texto é do texto: não apaga o passo
    fireEvent.keyDown(textarea('c'), { key: 'Delete' });
    expect(nodes(store)).toHaveLength(3);
  });
  it('Enter na linha (fora do texto) cria uma fala depois dela, com a mesma personagem, e foca o texto', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" />);
    rowOf('n1').focus();
    fireEvent.keyDown(rowOf('n1'), { key: 'Enter' });
    const created = nodes(store)[1] as { id: string; type: string; speaker?: string };
    expect(created).toMatchObject({ type: 'line', speaker: 'alice' });
    expect(document.activeElement).toBe(textarea(created.id));
  });
});

describe('menu de passos com busca e "+" entre linhas (F3.8, #300)', () => {
  const plus = (id: string) => within(document.querySelector(`.se-script [data-node="${id}"]`) as HTMLElement).getByRole('button', { name: 'Insert step here' });
  it('abre agrupado por tipo, filtra digitando, escolhe com Enter e devolve o foco ao "+"', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" />);
    fireEvent.click(plus('n1'));
    const list = screen.getByRole('listbox');
    expect(within(list).getAllByRole('group').map((g) => g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby') as string)?.textContent)).toEqual(['Dialogue', 'Flow', 'Scene, image and sound', 'Logic and plugins']);
    expect(within(list).getAllByRole('option')).toHaveLength(14);
    const search = screen.getByRole('combobox', { name: 'Search step types' });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: 'wai' } });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Wait']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No step type matches.')).toBeVisible();
    fireEvent.change(search, { target: { value: 'ev' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(nodes(store).map((n) => n.type)).toEqual(['line', 'emit', 'choice', 'end']);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(plus('n1')).toHaveFocus();
  });

  it('setas mudam a opção ativa e Esc fecha sem criar nada', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" />);
    fireEvent.click(plus('n1'));
    const search = screen.getByRole('combobox', { name: 'Search step types' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.textContent)).toEqual(['Choice']);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(nodes(store)).toHaveLength(3);
    expect(plus('n1')).toHaveFocus();
  });

  it('com o filtro de anotações escondendo o passo selecionado, ainda há uma linha na ordem de Tab (F3.10)', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'a', type: 'line', text: 'sem nota' },
      { id: 'b', type: 'line', text: 'com nota', note: 'lembrar' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="a" />);
    fireEvent.click(screen.getByRole('checkbox', { name: /with a note/i }));
    expect(document.querySelector('.se-script [data-node="a"]')).toBeNull();
    const stops = [...document.querySelectorAll<HTMLElement>('.se-script .se-row')].filter((r) => r.tabIndex === 0);
    expect(stops).toHaveLength(1);
    expect(stops[0]?.closest('li')?.getAttribute('data-node')).toBe('b');
  });
});

describe('erros do editor em linguagem simples e fecháveis (F3.7, #299)', () => {
  it('apagar o único passo explica o que fazer, deixa o caminho técnico só nos detalhes e pode ser fechado', () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [{ id: 'only', type: 'line', text: 'sozinho' }];
    render(<SceneEditor store={store} initialSceneId="s1" />);
    fireEvent.click(within(document.querySelector('[data-node="only"]') as HTMLElement).getByRole('button', { name: 'Remove' }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('A scene needs at least one step. Add another step before deleting this one.')).toBeVisible();
    // o texto técnico existe, mas dentro de "Detalhes técnicos" (recolhido)
    expect(alert.querySelector('details')?.open).toBe(false);
    expect(within(alert).getByText('Technical details')).toBeInTheDocument();
    expect(nodes(store)).toHaveLength(1);
    // a edição que falhou não entra no histórico: o que desfazer continua sendo só o que já havia
    expect(store.getState().undoStack).toHaveLength(0);
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss message' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('coluna de cenas por capítulo (F3.11, #303)', () => {
  const setup = () => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as Record<string, Record<string, unknown>>;
    doc.chapters = { c1: { id: 'c1', title: 'Capítulo um' }, c2: { id: 'c2', title: 'Capítulo dois' } };
    doc.scenes = {
      s1: { id: 's1', chapter: 'c1', title: 'Praia', nodes: [{ id: 'n1', type: 'line', text: 'Oi' }, { id: 'n2', type: 'end' }] },
      s2: { id: 's2', chapter: 'c2', title: 'Cais', nodes: [{ id: 'm1', type: 'end' }] },
      s3: { id: 's3', chapter: null, title: 'Menu', nodes: [{ id: 'g1', type: 'end' }] },
    };
    render(<SceneEditor store={store} initialSceneId="s1" />);
    return store;
  };
  const scenesOf = (store: DocumentStore) => Object.values(store.getState().doc.scenes as Record<string, { id: string; title: string; chapter: string | null }>);
  const act = (title: string, item: string | RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${title}` }));
    fireEvent.click(screen.getByRole('menuitem', { name: item }));
  };

  it('agrupa por capítulo, com as cenas globais à parte, e a busca filtra', () => {
    setup();
    const names = () => screen.queryAllByRole('treeitem').map((r) => `${r.getAttribute('aria-level')} ${r.querySelector('.st-name')?.textContent}`);
    expect(names()).toEqual(['1 Capítulo um', '2 Praia', '1 Capítulo dois', '2 Cais', '1 Scenes with no chapter', '2 Menu']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chapters and scenes' }), { target: { value: 'CAIS' } });
    expect(names()).toEqual(['1 Capítulo dois', '2 Cais']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chapters and scenes' }), { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing matches the search.')).toBeVisible();
  });

  it('renomeia pelo menu: Enter grava, Esc cancela', () => {
    const store = setup();
    act('Praia', 'Rename');
    const box = screen.getByRole('textbox', { name: 'New scene name' });
    fireEvent.change(box, { target: { value: 'Praia ao pôr do sol' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(scenesOf(store).find((s) => s.id === 's1')?.title).toBe('Praia ao pôr do sol');
    act('Cais', 'Rename');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New scene name' }), { key: 'Escape' });
    expect(scenesOf(store).find((s) => s.id === 's2')?.title).toBe('Cais');
  });

  it('duplica a cena (cópia no mesmo capítulo, já aberta) e Ctrl+Z desfaz', () => {
    const store = setup();
    act('Praia', 'Duplicate');
    const copy = scenesOf(store).find((s) => s.title === 'Praia (copy)');
    expect(copy).toMatchObject({ chapter: 'c1' });
    expect(document.querySelector(`[data-row="s:${copy!.id}"]`)).toHaveAttribute('aria-selected', 'true');
    store.undo();
    expect(scenesOf(store)).toHaveLength(3);
  });

  const confirmDelete = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete scene' }));

  it('move entre capítulos e para global; apagar confirma e diz quem leva à cena', () => {
    const store = setup();
    act('Praia', 'Move to…');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Move “Praia” to…' })).getByRole('button', { name: 'Capítulo dois' }));
    expect(scenesOf(store).find((s) => s.id === 's1')?.chapter).toBe('c2');
    act('Praia', 'Move to…');
    fireEvent.click(screen.getByRole('button', { name: 'Leave without a chapter' }));
    expect(scenesOf(store).find((s) => s.id === 's1')?.chapter).toBeNull();
    act('Cais', 'Delete');
    confirmDelete();
    expect(scenesOf(store).map((s) => s.id).sort()).toEqual(['s1', 's3']);
    store.undo();
    expect(scenesOf(store)).toHaveLength(3);
    // uma cena que termina indo para s3 aparece no aviso e volta à seleção de cenas
    store.applyEdit([{ op: 'replace', path: '/scenes/s2/nodes/@m1/then', value: { scene: 's3' } }].map((o) => ({ ...o, op: 'add' }) as never), { label: 'x', autoTest: true });
    act('Menu', 'Delete');
    expect(screen.getByRole('dialog')).toHaveTextContent('These scenes lead to it and will go back to scene selection: Cais.');
    expect(scenesOf(store)).toHaveLength(3);
    confirmDelete();
    expect(scenesOf(store)).toHaveLength(2);
    expect(store.getState().doc.scenes.s2).toMatchObject({ nodes: [{ then: 'schedule' }] });
  });
});

describe('seletores por nome (F3.4, #296)', () => {
  const setup = (nodesList: unknown[], extra?: (doc: Record<string, unknown>) => void, manifests?: ReadonlyMap<string, unknown>) => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as Record<string, Record<string, unknown>>;
    (doc.scenes!.s1 as { nodes: unknown[] }).nodes = nodesList;
    doc.assets = { 'bg/beach': { type: 'background', path: 'bg/beach.png' }, 'music/calm': { type: 'audio_music', path: 'music/calm.ogg' }, 'sprites/alice_happy': { type: 'sprite', path: 's/h.png' } };
    doc.characters = { alice: { id: 'alice', name: 'Alice', default_expression: 'neutral', expressions: { neutral: 'sprites/alice_happy', happy: 'sprites/alice_happy' } } };
    extra?.(doc);
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId={(nodesList[0] as { id: string }).id} manifests={manifests as never} />);
    return store;
  };
  const options = (el: HTMLElement) => [...(el as HTMLSelectElement).options].map((o) => o.textContent);

  it('expressão: lista as do personagem escolhido, com o padrão nomeado, e não grava texto livre', () => {
    const store = setup([{ id: 'sh', type: 'show', character: 'alice' }]);
    const box = screen.getByLabelText('Expression');
    expect(options(box)).toEqual(['Default (neutral)', 'neutral', 'happy']);
    fireEvent.change(box, { target: { value: 'happy' } });
    expect((nodes(store)[0] as { expression?: string }).expression).toBe('happy');
  });

  it('expressão que sumiu do personagem continua visível e marcada', () => {
    setup([{ id: 'sh', type: 'show', character: 'alice', expression: 'angry' }]);
    expect(options(screen.getByLabelText('Expression'))).toContain('angry (not found in the project)');
  });

  it('áudio só oferece assets de áudio; fundo só oferece imagens', () => {
    setup([{ id: 'au', type: 'audio', action: 'play', channel: 'music' }]);
    expect(options(screen.getByLabelText('Asset'))).toEqual(['—', 'music/calm']);
  });

  it('fundo oferece imagens do projeto', () => {
    setup([{ id: 'bg', type: 'background' }]);
    expect(options(screen.getByLabelText('Asset'))).toEqual(['—', 'bg/beach', 'sprites/alice_happy']);
  });

  it('final e evento são listas do que o projeto declara (R012, W015): nada se digita, o órfão fica marcado', () => {
    const store = setup(
      [
        { id: 'e1', type: 'end', ending: 'antigo' },
        { id: 'e2', type: 'emit', event: 'story.peixe' },
        { id: 'e3', type: 'end' },
      ],
      (doc) => {
        (doc.project as unknown as Record<string, unknown>).endings = [{ id: 'bom', title: 'Final bom' }, { id: 'ruim', title: 'ruim' }];
        (doc.project as unknown as Record<string, unknown>).events = [{ name: 'story.peixe' }, { name: 'story.sorvete' }];
      },
    );
    const ending = screen.getByLabelText('Ending') as HTMLSelectElement;
    expect(ending.tagName).toBe('SELECT');
    expect(options(ending)).toEqual(['—', 'antigo (not found in the project)', 'Final bom (bom)', 'ruim']);
    fireEvent.change(ending, { target: { value: 'bom' } });
    expect((nodes(store)[0] as { ending?: string }).ending).toBe('bom');
    fireEvent.click(document.querySelector('[data-node="e2"] .se-row') as HTMLElement);
    const event = screen.getByLabelText('Event') as HTMLSelectElement;
    expect(options(event)).toEqual(['—', 'story.peixe', 'story.sorvete']);
    fireEvent.change(event, { target: { value: 'story.sorvete' } });
    expect((nodes(store)[1] as { event?: string }).event).toBe('story.sorvete');
  });

  it('sem finais ou eventos declarados a lista diz onde cadastrar', () => {
    setup([{ id: 'e1', type: 'end' }]);
    expect(options(screen.getByLabelText('Ending'))).toEqual(['No endings declared — add them in Project settings']);
  });

  it('cursor: os cinco nomes prontos e as imagens do projeto', () => {
    const store = setup([{ id: 'i', type: 'interact', hotspots: [{ id: 'h1', area: { rect: [0, 0, 1, 1] } }] }]);
    const box = screen.getByLabelText('Cursor');
    expect(options(box)).toEqual(['—', 'Default', 'Look', 'Talk', 'Use', 'Walk', 'bg/beach', 'sprites/alice_happy']);
    fireEvent.change(box, { target: { value: 'look' } });
    expect(((nodes(store)[0] as unknown as { hotspots: { cursor?: string }[] }).hotspots[0])?.cursor).toBe('look');
  });

  it('atividade: escolhida pelo nome, agrupada por plugin; sem manifesto, texto com a dica', () => {
    const manifests = new Map([['fishing', { id: 'fishing', namespace: 'fishing', name: 'Pesca', activities: [{ id: 'fishing_game', name: 'Minigame de pesca', outcomes: ['won', 'lost'] }] }]]);
    const store = setup([{ id: 'p', type: 'plugin', activity: 'fishing.old' }], undefined, manifests);
    const box = screen.getByLabelText('Activity');
    expect(options(box)).toEqual(['—', 'fishing.old (not found in the project)', 'Minigame de pesca']);
    fireEvent.change(box, { target: { value: 'fishing.fishing_game' } });
    expect((nodes(store)[0] as { activity?: string }).activity).toBe('fishing.fishing_game');
  });

  it('atividade sem plugin com manifesto cai no texto', () => {
    setup([{ id: 'p', type: 'plugin', activity: 'x.y' }]);
    expect((screen.getByLabelText('Activity') as HTMLInputElement).tagName).toBe('INPUT');
  });
});

describe('passo de plugin por formulário (F3.12, #304)', () => {
  const fishing = JSON.parse(readFileSync(resolve(process.cwd(), '../docs/specs/examples/fishing-plugin/plugin.json'), 'utf8')) as Record<string, unknown>;
  const manifests = new Map([['fishing', fishing]]);
  const setup = (withVars = true) => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as Record<string, Record<string, unknown>>;
    (doc.scenes!.s1 as { nodes: unknown[]; variables?: unknown }).nodes = [
      { id: 'p', type: 'plugin', activity: 'fishing.fishing_game' },
      { id: 'a', type: 'line', text: 'Venceu' },
      { id: 'b', type: 'line', text: 'Perdeu' },
    ];
    if (withVars) (doc.scenes!.s1 as { variables?: unknown }).variables = [{ key: 'won', name: 'Ganhou', type: 'boolean', default: false }, { key: 'caught', name: 'Peixes', type: 'integer', default: 0 }];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="p" manifests={manifests as never} />);
    return store;
  };
  const node = (s: DocumentStore) => nodes(s)[0] as unknown as { params?: Record<string, unknown>; on_result?: { outcomes?: Record<string, string>; effects?: unknown[] } };

  it('configura o minigame de pesca sem escrever JSON', () => {
    const store = setup();
    expect(document.querySelector('.se-side textarea.se-json')).toBeNull();
    const diff = screen.getByLabelText('Difficulty *');
    expect([...(diff as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['—', 'easy', 'normal', 'hard']);
    fireEvent.change(diff, { target: { value: 'hard' } });
    fireEvent.change(screen.getByLabelText('Duration (seconds)'), { target: { value: '120' } });
    expect(node(store).params).toEqual({ difficulty: 'hard', duration_seconds: 120 });
    // fora do intervalo do schema: aviso e nada gravado
    fireEvent.change(screen.getByLabelText('Duration (seconds)'), { target: { value: '5' } });
    expect(screen.getByText('Must be between 10 and 300.')).toBeVisible();
    expect(node(store).params).toEqual({ difficulty: 'hard', duration_seconds: 120 });
    fireEvent.change(screen.getByLabelText('Duration (seconds)'), { target: { value: '' } });
    expect(node(store).params).toEqual({ difficulty: 'hard' });
    // "Para onde ir" por desfecho, com o rótulo do manifesto e não o nome técnico
    expect(screen.getByText('Where to go')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Won'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Lost'), { target: { value: 'b' } });
    expect(node(store).on_result?.outcomes).toEqual({ won: 'a', lost: 'b' });
    fireEvent.change(screen.getByLabelText('Won'), { target: { value: '' } });
    expect(node(store).on_result?.outcomes).toEqual({ lost: 'b' });
  });

  it('avisa que pular vale como o desfecho padrão e se ele não tem destino', () => {
    setup();
    expect(screen.getByText('If the player skips, the result counts as “Lost”, but that outcome has no destination, so the story just continues and none of the effects above are applied.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Lost'), { target: { value: 'b' } });
    expect(screen.getByText('If the player skips, the story goes to “Lost” and none of the effects above are applied.')).toBeVisible();
  });

  it('oferece os efeitos sugeridos como frases e é o autor quem escolhe a variável', () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Add a suggested effect…'), { target: { value: 'won_flag' } });
    // nada é gravado até o autor escolher a variável
    expect(node(store).on_result).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Variable for “Store whether the player won”'), { target: { value: 'scene.won' } });
    expect(node(store).on_result?.effects).toEqual([{ op: 'set', variable: 'scene.won', value: { result: 'won' } }]);
    fireEvent.change(screen.getByLabelText('Add a suggested effect…'), { target: { value: 'fish_count' } });
    const pick = screen.getByLabelText('Variable for “Add fish caught”') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toEqual(['—', 'Peixes']);
    fireEvent.change(pick, { target: { value: 'scene.caught' } });
    expect(node(store).on_result?.effects?.[1]).toEqual({ op: 'add', variable: 'scene.caught', value: { result: 'fish_count' } });
  });

  it('sem variável do tipo pedido, explica em vez de gravar um efeito inválido', () => {
    const store = setup(false);
    fireEvent.change(screen.getByLabelText('Add a suggested effect…'), { target: { value: 'won_flag' } });
    expect(screen.getByText('Create a variable of type boolean first to use “Store whether the player won”.')).toBeVisible();
    expect(node(store).on_result).toBeUndefined();
  });

  it('o grafo mostra os desfechos do manifesto, com o rótulo do autor', () => {
    const labels = nodeHandles({ id: 'p', type: 'plugin', activity: 'fishing.fishing_game' } as never, undefined, () => ({ outcomes: ['won', 'lost'], labels: { won: 'Won', lost: 'Lost' } })).map((h) => `${h.handle}=${h.label}`);
    expect(labels).toContain('outcome:won=Won');
    expect(labels).toContain('outcome:lost=Lost');
  });

  it('aceite em pt-BR: textos do manifesto vêm de plugin_locales e o efeito sugerido pede a variável', () => {
    useI18n.getState().setLocale('pt-BR');
    try {
      const store = setup();
      expect([...(screen.getByLabelText('Dificuldade *') as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['—', 'easy', 'normal', 'hard']);
      expect(screen.getByLabelText('Duração (segundos)')).toBeVisible();
      expect(screen.getByText('Quão rápido os peixes escapam.')).toBeVisible();
      fireEvent.change(screen.getByLabelText('Dificuldade *'), { target: { value: 'hard' } });
      fireEvent.change(screen.getByLabelText('Ganhou'), { target: { value: 'a' } });
      fireEvent.change(screen.getByLabelText('Perdeu'), { target: { value: 'b' } });
      fireEvent.change(screen.getByLabelText('Adicionar um efeito sugerido…'), { target: { value: 'won_flag' } });
      expect([...(screen.getByLabelText('Adicionar um efeito sugerido…') as HTMLSelectElement).options].map((o) => o.textContent)).toContain('Guardar se venceu');
      fireEvent.change(screen.getByLabelText('Variável para “Guardar se venceu”'), { target: { value: 'scene.won' } });
      expect(node(store).params).toEqual({ difficulty: 'hard' });
      expect(node(store).on_result).toEqual({ outcomes: { won: 'a', lost: 'b' }, effects: [{ op: 'set', variable: 'scene.won', value: { result: 'won' } }] });
      expect(screen.getByText('Se o jogador pular, a história vai para “Perdeu” e nenhum dos efeitos acima é aplicado.')).toBeVisible();
      // o nome da atividade também vem traduzido
      expect(screen.getByLabelText('Atividade')).toHaveDisplayValue('Sessão de pesca');
    } finally {
      useI18n.getState().setLocale('en');
    }
  });
});

describe('cor e ícone por tipo de passo (F5.4, #318)', () => {
  it('Roteiro e Grafo mostram o mesmo ícone e cor para cada tipo, sempre com o nome escrito', () => {
    const store = makeStore();
    render(<SceneEditor store={store} initialSceneId="s1" />);
    const types = [...document.querySelectorAll<HTMLElement>('.se-script .se-type')];
    expect(types.length).toBe(3);
    for (const el of types) {
      expect(el.querySelector('[aria-hidden="true"]')?.textContent).not.toBe('');
      expect(el.style.getPropertyValue('--step-hue')).not.toBe('');
      expect(el.textContent).toMatch(/Line|Choice|End/);
    }
    const hues = new Set(types.map((el) => el.style.getPropertyValue('--step-hue')));
    expect(hues.size).toBe(3);
  });
});

describe('seleção de vários passos (F5.1, #315)', () => {
  const setup = () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'a', type: 'line', text: 'A' },
      { id: 'b', type: 'line', text: 'B' },
      { id: 'c', type: 'choice', prompt: 'Q', options: [{ id: 'o1', text: 'X', goto: 'b' }] },
      { id: 'd', type: 'line', text: 'D' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="a" />);
    return store;
  };
  const row = (id: string) => document.querySelector(`li[data-node="${id}"] .se-row`) as HTMLElement;
  const ids = (s: DocumentStore) => (s.getState().doc.scenes.s1!.nodes as { id: string }[]).map((n) => n.id);

  it('Ctrl+clique soma passos, Shift+clique pega o intervalo e Esc limpa', () => {
    setup();
    fireEvent.click(row('b'), { ctrlKey: true });
    expect(screen.getByText('2 steps selected')).toBeVisible();
    fireEvent.click(row('d'), { shiftKey: true });
    expect(screen.getByText('4 steps selected')).toBeVisible();
    fireEvent.click(row('c'));
    expect(screen.queryByRole('toolbar', { name: 'Selected steps' })).toBeNull();
  });

  it('apagar vários passos é um só passo de desfazer', () => {
    const store = setup();
    fireEvent.click(row('b'));
    fireEvent.click(row('d'), { ctrlKey: true });
    const before = store.getState().undoStack.length;
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Selected steps' })).getByRole('button', { name: 'Delete' }));
    expect(ids(store)).toEqual(['a', 'c', 'e']);
    expect(store.getState().undoStack).toHaveLength(before + 1);
    store.undo();
    expect(ids(store)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('duplicar e colar criam cópias com ids novos, refazem as ligações entre elas e desfazem de uma vez', () => {
    const store = setup();
    fireEvent.click(row('b'));
    fireEvent.click(row('c'), { ctrlKey: true });
    const before = store.getState().undoStack.length;
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Selected steps' })).getByRole('button', { name: 'Duplicate' }));
    const list = store.getState().doc.scenes.s1!.nodes as { id: string; type: string; options?: { id: string; goto: string }[] }[];
    expect(list.map((n) => n.type)).toEqual(['line', 'line', 'choice', 'line', 'choice', 'line', 'end']);
    const [copyB, copyC] = [list[3]!, list[4]!];
    expect(new Set(list.map((n) => n.id)).size).toBe(7);
    // a opção copiada aponta para a cópia de "b" (também copiada), e o original continua apontando para "b"
    expect(copyC.options![0]!.goto).toBe(copyB.id);
    expect(copyC.options![0]!.id).not.toBe('o1');
    expect(list[2]!.options![0]!.goto).toBe('b');
    expect(store.getState().undoStack).toHaveLength(before + 1);
    store.undo();
    expect(ids(store)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('Ctrl+C e Ctrl+V na linha copiam e colam; Delete apaga a seleção', () => {
    const store = setup();
    fireEvent.click(row('a'));
    fireEvent.click(row('b'), { ctrlKey: true });
    fireEvent.keyDown(row('b'), { key: 'c', ctrlKey: true });
    fireEvent.keyDown(row('b'), { key: 'v', ctrlKey: true });
    expect(ids(store)).toHaveLength(7);
    const pasted = (store.getState().doc.scenes.s1!.nodes as { id: string; text?: string }[]).slice(2, 4).map((n) => n.text);
    expect(pasted).toEqual(['A', 'B']);
    fireEvent.keyDown(row(ids(store)[2]!), { key: 'Delete' });
    expect(ids(store)).toHaveLength(5);
  });

  it('marca vários passos para o modo stream de uma vez', () => {
    const store = setup();
    fireEvent.click(row('a'));
    fireEvent.click(screen.getByRole('button', { name: 'Show stream mode options' }));
    fireEvent.click(row('b'), { shiftKey: true });
    fireEvent.click(within(screen.getByRole('toolbar', { name: 'Selected steps' })).getByRole('button', { name: 'Only censored' }));
    const nodes2 = store.getState().doc.scenes.s1!.nodes as { censor?: string }[];
    expect([nodes2[0]!.censor, nodes2[1]!.censor, nodes2[2]!.censor]).toEqual(['only', 'only', undefined]);
  });
});

describe('busca na cena e no projeto (F5.2, #316)', () => {
  it('acha sem ligar para acento ou caixa e o resultado leva ao passo, inclusive em outra cena', () => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { scenes: Record<string, unknown> };
    doc.scenes.s2 = { id: 's2', chapter: 'c1', title: 'Cidade', nodes: [{ id: 'x1', type: 'line', text: 'Pescar é bom!' }, { id: 'x2', type: 'end' }] };
    render(<SceneEditor store={store} initialSceneId="s1" />);
    fireEvent.change(screen.getByLabelText('Search text'), { target: { value: 'PESCAR' } });
    // nesta cena: a opção "Pescar" da escolha
    expect(screen.getByText('1 found')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Where to search'), { target: { value: 'project' } });
    expect(screen.getByText('2 found')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Cidade · step 1/ }));
    expect(document.querySelector('li[data-node="x1"]')).toHaveClass('selected');
    fireEvent.change(screen.getByLabelText('Search text'), { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing found.')).toBeVisible();
  });
});

describe('grafo: organizar (F5.3, #317)', () => {
  it('o botão Organizar apaga as posições salvas num só passo de desfazer, sem tocar o resto de editor', () => {
    const store = makeStore();
    const list = store.getState().doc.scenes.s1!.nodes as { id: string; editor?: Record<string, unknown> }[];
    list[0]!.editor = { x: 10, y: 20 };
    list[1]!.editor = { x: 30, y: 40, color: 'red' };
    render(<SceneEditor store={store} initialSceneId="s1" />);
    act(() => fireEvent.click(screen.getByRole('tab', { name: 'Graph' })));
    const before = store.getState().undoStack.length;
    fireEvent.click(screen.getByRole('button', { name: 'Organize' }));
    const after = store.getState().doc.scenes.s1!.nodes as { editor?: Record<string, unknown> }[];
    expect(after[0]!.editor).toBeUndefined();
    expect(after[1]!.editor).toEqual({ color: 'red' });
    expect(store.getState().undoStack).toHaveLength(before + 1);
    store.undo();
    expect((store.getState().doc.scenes.s1!.nodes as { editor?: unknown }[])[0]!.editor).toEqual({ x: 10, y: 20 });
  });
});

describe('efeito que pode falhar sugere Se falhar e Habilitada se (F3.14, #306)', () => {
  const setup = (nodesList: unknown[]) => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { variables: unknown; scenes: Record<string, { nodes: unknown[] }> };
    doc.variables = { global: [{ key: 'dinheiro', name: 'Dinheiro', type: 'integer', default: 50, constraints: { min: 0, on_overflow: 'reject' } }, { key: 'livre', name: 'Livre', type: 'integer', default: 0 }] };
    doc.scenes.s1!.nodes = nodesList;
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId={(nodesList[0] as { id: string }).id} />);
    return store;
  };

  it('passo de efeitos: avisa para definir Se falhar, e some quando já há destino', () => {
    setup([{ id: 'f', type: 'effects', effects: [{ op: 'subtract', variable: 'global.dinheiro', value: 10 }] }, { id: 'e', type: 'end' }]);
    expect(screen.getByText(/This effect can fail/)).toBeVisible();
    cleanup();
    setup([{ id: 'f', type: 'effects', on_fail: 'e', effects: [{ op: 'subtract', variable: 'global.dinheiro', value: 10 }] }, { id: 'e', type: 'end' }]);
    expect(screen.queryByText(/This effect can fail/)).toBeNull();
  });

  it('variável sem reject não avisa', () => {
    setup([{ id: 'f', type: 'effects', effects: [{ op: 'subtract', variable: 'global.livre', value: 10 }] }, { id: 'e', type: 'end' }]);
    expect(screen.queryByText(/This effect can fail/)).toBeNull();
  });

  it('opção que pode falhar: sugere a condição "tem pelo menos o que será tirado"', () => {
    const store = setup([{ id: 'c', type: 'choice', prompt: 'Comprar?', options: [{ id: 'o1', text: 'Comprar', effects: [{ op: 'subtract', variable: 'global.dinheiro', value: 10 }] }] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Suggest the condition' }));
    const opt = (nodes(store)[0] as unknown as { options: { enabled_if?: unknown }[] }).options[0]!;
    expect(opt.enabled_if).toEqual([{ variable: 'global.dinheiro', operator: 'greater_than_or_equal', value: 10 }]);
    expect(screen.queryByText(/This effect can fail/)).toBeNull();
  });
});

describe('texto com {variável} (F5.8, #322)', () => {
  const setup = (text: string) => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { variables: unknown; scenes: Record<string, { nodes: unknown[] }> };
    doc.variables = { global: [{ key: 'dinheiro', name: 'Dinheiro', type: 'integer', default: 50 }] };
    doc.scenes.s1!.nodes = [{ id: 'd', type: 'line', text }];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="d" />);
    return store;
  };

  it('mostra {variável} como pastilha com o nome e alerta a que não existe', () => {
    setup('Você tem {global.dinheiro} e {global.fantasma}, {{literal}}.');
    const preview = screen.getAllByLabelText('Preview with variables')[0]!;
    expect(within(preview).getByText('Dinheiro')).toHaveClass('interp-chip');
    expect(within(preview).getByText('global.fantasma')).toHaveClass('interp-chip-missing');
    expect(preview.textContent).toContain('{literal}');
  });

  it('digitar { abre a lista e escolher insere {id}', () => {
    const store = setup('Tenho ');
    const area = screen.getAllByLabelText('Text')[0] as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'Tenho {', selectionStart: 7 } });
    fireEvent.mouseDown(within(screen.getByRole('listbox', { name: 'Variables' })).getByText(/Dinheiro/));
    expect((nodes(store)[0] as unknown as { text: string }).text).toBe('Tenho {global.dinheiro}');
  });

  it('teclado: ↓ + Enter insere sem criar passo (a lista ganha as teclas do Roteiro)', () => {
    const store = setup('Tenho ');
    const area = screen.getAllByLabelText('Text')[0] as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'Tenho {', selectionStart: 7 } });
    expect(area).toHaveAttribute('aria-controls');
    const first = area.getAttribute('aria-activedescendant');
    expect(first).toBeTruthy();
    fireEvent.keyDown(area, { key: 'ArrowDown' });
    fireEvent.keyDown(area, { key: 'ArrowUp' });
    expect(area.getAttribute('aria-activedescendant')).toBe(first);
    fireEvent.keyDown(area, { key: 'Enter' });
    const list = nodes(store);
    expect(list).toHaveLength(1);
    expect((list[0] as unknown as { text: string }).text).toBe('Tenho {global.dinheiro}');
    expect(screen.queryByRole('listbox', { name: 'Variables' })).toBeNull();
  });

  it('teclado: Tab insere e Esc fecha a lista sem sair do campo', () => {
    const store = setup('Tenho ');
    const area = screen.getAllByLabelText('Text')[0] as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'Tenho {', selectionStart: 7 } });
    fireEvent.keyDown(area, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Variables' })).toBeNull();
    expect(area).not.toHaveAttribute('aria-controls');
    expect(area).not.toHaveAttribute('aria-activedescendant');
    expect(nodes(store)).toHaveLength(1);
    fireEvent.change(area, { target: { value: 'Tenho {d', selectionStart: 8 } });
    fireEvent.keyDown(area, { key: 'Tab' });
    expect((nodes(store)[0] as unknown as { text: string }).text).toBe('Tenho {global.dinheiro}');
  });
});

describe('mini-palco e área desenhada (F5.5/F5.6, #319, #320)', () => {
  const setup = () => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { assets: Record<string, unknown>; scenes: Record<string, { nodes: unknown[] }> };
    doc.assets['bg/praia'] = { path: 'backgrounds/praia.png', type: 'background' };
    doc.scenes.s1!.nodes = [
      { id: 'bg', type: 'background', asset: 'bg/praia' },
      { id: 'i', type: 'interact', hotspots: [{ id: 'h1', label: 'Concha', area: { rect: [0.1, 0.1, 0.2, 0.2] } }, { id: 'h2', label: 'Barco', area: { rect: [0.5, 0.5, 0.2, 0.2] } }] },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="i" />);
    return store;
  };

  it('mostra o palco do passo e as áreas dos hotspots sobre o cenário', () => {
    setup();
    expect(screen.getByText('Stage at this step')).toBeVisible();
    expect(document.querySelectorAll('.mini-area')).toHaveLength(2);
    expect(document.querySelector('[data-hotspot="h1"]')).toHaveClass('mini-area-on');
  });

  it('arrastar sobre a imagem redesenha a área do hotspot escolhido (um passo de desfazer)', () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Area to draw'), { target: { value: 'h2' } });
    const frame = document.querySelector('.mini-stage-frame') as HTMLElement;
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    const svg = document.querySelector('.mini-stage-areas') as SVGElement;
    fireEvent.pointerDown(svg, { clientX: 40, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 120, clientY: 80, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 120, clientY: 80, pointerId: 1 });
    const hs = (nodes(store)[1] as unknown as { hotspots: { id: string; area: { rect: number[] } }[] }).hotspots;
    expect(hs.find((h) => h.id === 'h2')!.area.rect).toEqual([0.2, 0.2, 0.4, 0.6]);
    expect(hs.find((h) => h.id === 'h1')!.area.rect).toEqual([0.1, 0.1, 0.2, 0.2]);
    store.undo();
    expect((nodes(store)[1] as unknown as { hotspots: { id: string; area: { rect: number[] } }[] }).hotspots[1]!.area.rect).toEqual([0.5, 0.5, 0.2, 0.2]);
  });

  it('um clique sem arrastar não mexe na área', () => {
    const store = setup();
    const svg = document.querySelector('.mini-stage-areas') as SVGElement;
    fireEvent.pointerDown(svg, { clientX: 5, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(svg, { clientX: 5, clientY: 5, pointerId: 1 });
    expect((nodes(store)[1] as unknown as { hotspots: { area: { rect: number[] } }[] }).hotspots[0]!.area.rect).toEqual([0.1, 0.1, 0.2, 0.2]);
  });

  it('o quadro segue a proporção de settings.resolution (4:3 e vertical), 16:9 sem ela', () => {
    for (const [resolution, expected] of [[[1024, 768], 4 / 3], [[1080, 1920], 9 / 16], [undefined, 16 / 9]] as const) {
      const store = makeStore();
      const doc = store.getState().doc as unknown as { project: Record<string, unknown>; scenes: Record<string, { nodes: unknown[] }> };
      doc.project.settings = resolution ? { resolution } : {};
      doc.scenes.s1!.nodes = [{ id: 'bg', type: 'background', asset: '' }];
      render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="bg" />);
      const frame = document.querySelector('.mini-stage-frame') as HTMLElement;
      expect(Number(frame.style.getPropertyValue('--stage-aspect'))).toBeCloseTo(expected);
      cleanup();
    }
  });
});

describe('linha do Roteiro, números e inspetor (avaliação de 31/12)', () => {
  /** Ligada fora da ordem do arquivo: toca a, c, b, e. */
  const setup = () => {
    const store = makeStore();
    (store.getState().doc.scenes.s1 as { nodes: unknown[] }).nodes = [
      { id: 'a', type: 'line', text: 'A', next: 'c' },
      { id: 'b', type: 'line', text: 'B', next: 'e' },
      { id: 'c', type: 'line', text: 'C', next: 'b' },
      { id: 'e', type: 'end' },
    ];
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="a" />);
    return store;
  };
  const played = () => [...document.querySelectorAll('.se-script > li')].map((li) => `${li.querySelector('.se-number')?.textContent}${li.getAttribute('data-node')}`);

  it('o número do passo é o mesmo no Roteiro e nas listas de destino', () => {
    setup();
    expect(played()).toEqual(['1a', '2c', '3b', '4e']);
    const next = within(document.querySelector('.se-inspector') as HTMLElement).getByLabelText('Next step') as HTMLSelectElement;
    expect([...next.options].map((o) => o.textContent)).toEqual(['—', '2. Line — C', '3. Line — B', expect.stringMatching(/^4\. /)]);
  });

  it('arrastar pela alça encaixa o passo no lugar mostrado; Esc desiste; um passo de desfazer', () => {
    const store = setup();
    const li = (id: string) => document.querySelector(`li[data-node="${id}"]`) as HTMLElement;
    const at = (id: string) => {
      document.elementFromPoint = () => li(id);
      vi.spyOn(li(id), 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 20, height: 20 } as DOMRect);
    };
    const grab = (id: string) => fireEvent.pointerDown(li(id).querySelector('.se-grip')!, { button: 0 });
    grab('a');
    at('c');
    fireEvent.pointerMove(window, { clientY: 15 });
    expect(li('c')).toHaveClass('se-drop-after');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(window);
    expect(played()).toEqual(['1a', '2c', '3b', '4e']);
    grab('c');
    at('b');
    fireEvent.pointerMove(window, { clientY: 15 });
    fireEvent.pointerUp(window);
    expect(played()).toEqual(['1a', '2b', '3c', '4e']);
    // depois do "Fim da cena" nada toca: ali não solta
    grab('a');
    at('e');
    fireEvent.pointerMove(window, { clientY: 15 });
    expect(document.querySelector('.se-drop-after')).toBeNull();
    fireEvent.pointerUp(window);
    act(() => void store.undo());
    expect(played()).toEqual(['1a', '2c', '3b', '4e']);
  });

  it('o inspetor recolhe e a escolha fica lembrada', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse the inspector' }));
    expect(document.querySelector('.se-inspector')).toBeNull();
    cleanup();
    setup();
    expect(document.querySelector('.se-inspector')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open the inspector' }));
    expect(document.querySelector('.se-inspector')).not.toBeNull();
  });

  it('o cenário oferece primeiro as imagens de cenário', () => {
    const store = makeStore();
    const doc = store.getState().doc as unknown as { assets: unknown; scenes: { s1: { nodes: unknown[] } } };
    doc.assets = { 'a/alice': { type: 'sprite', path: 'a.png' }, 'bg/beach': { type: 'background', path: 'b.png' } };
    doc.scenes.s1.nodes[0] = { id: 'n1', type: 'background', asset: '' };
    render(<SceneEditor store={store} initialSceneId="s1" initialNodeId="n1" />);
    const box = within(document.querySelector('.se-inspector') as HTMLElement).getAllByRole('combobox')[1] as HTMLSelectElement;
    expect([...box.options].map((o) => o.value)).toEqual(['', 'bg/beach', 'a/alice']);
    expect(box.querySelector('optgroup')).toHaveAttribute('label', 'Other images');
  });
});
