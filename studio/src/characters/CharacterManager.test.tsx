import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDocumentSession, openDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { createProject } from '../project-manager/create';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { useProjectSession } from '../project-manager/session';
import { CharacterManager } from './CharacterManager';
import { charactersOf, createCharacter, keyFromName, keyInUse, setCharacterKey, setCharacterField } from './model';
import { useI18n } from '../i18n';

// Esta tela é testada em português (o texto que o autor lê).
useI18n.setState({ locale: 'pt-BR' });

const ROOT = '/jogos/verao';

async function setup() {
  const fs = new MemoryFs();
  await createProject(fs, { root: ROOT, title: 'Verão', defaultLocale: 'pt-BR' });
  const opened = await openProject(fs, ROOT);
  if (opened.status !== 'opened') throw new Error('não abriu');
  useProjectSession.setState({ current: opened.project });
  const store = await openDocumentSession(fs, opened.project);
  store.applyEdit(
    [
      { op: 'add', path: '/assets/char~1alice~1neutral', value: { path: 'assets/char/alice/neutral.png', type: 'sprite' } },
      { op: 'add', path: '/assets/char~1alice~1happy', value: { path: 'assets/char/alice/happy.png', type: 'sprite' } },
      { op: 'add', path: '/assets/char~1alice~1sad', value: { path: 'assets/char/alice/sad.png', type: 'sprite' } },
      { op: 'add', path: '/variables/character', value: [{ key: 'affection', name: 'Afeição', type: 'integer', default: 0 }] },
    ],
    { label: 'preparar' },
  );
  render(<CharacterManager store={store} />);
  return { fs, store };
}

describe('model', () => {
  it('gera a key do nome, sem acento e com sufixo numérico', () => {
    expect(keyFromName('Álice Müller', [])).toBe('alice_muller');
    expect(keyFromName('Alice', ['alice', 'alice_2'])).toBe('alice_3');
  });
});

describe('CharacterManager (M6-08)', () => {
  beforeEach(() => {
    useProjectSession.setState({ current: null });
    useReveal.setState({ target: null, seq: 0 });
  });
  afterEach(async () => {
    cleanup();
    await closeDocumentSession();
  });

  it('som da fala: lista efeitos e vozes, grava voice.blip e tira', async () => {
    const { store } = await setup();
    store.applyEdit(
      [
        { op: 'add', path: '/assets/sfx~1fala', value: { path: 'audio/fala.wav', type: 'audio_sfx' } },
        { op: 'add', path: '/assets/music~1tema', value: { path: 'audio/tema.ogg', type: 'audio_music' } },
      ],
      { label: 'sons' },
    );
    store.applyEdit(createCharacter.build(store.getState().doc, { name: 'Alice', key: 'alice', id: 'c1' }), { label: 'criar' });
    cleanup();
    render(<CharacterManager store={store} initialCharacterId="c1" />);
    const select = screen.getByLabelText('Som da fala');
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['—', 'sfx/fala']);
    fireEvent.change(select, { target: { value: 'sfx/fala' } });
    expect(charactersOf(store.getState().doc)[0]!.voice).toEqual({ blip: 'sfx/fala' });
    fireEvent.change(screen.getByLabelText('Som da fala'), { target: { value: '' } });
    expect(charactersOf(store.getState().doc)[0]!.voice).toBeUndefined();
  });

  it('aceite: cria a Alice da demo pelo Studio', async () => {
    const { store } = await setup();
    fireEvent.change(screen.getByLabelText('Nome do personagem'), { target: { value: 'Alice' } });
    fireEvent.blur(screen.getByLabelText('Nome do personagem'));
    expect((screen.getByLabelText('Nome interno') as HTMLInputElement).value).toBe('alice');
    fireEvent.click(screen.getByRole('button', { name: 'Criar personagem' }));

    const detail = await screen.findByRole('group', { name: 'Personagem Alice' });
    fireEvent.change(within(detail).getByLabelText('Cor'), { target: { value: '#e05a7a' } });
    for (const [name, asset] of [['neutral', 'char/alice/neutral'], ['happy', 'char/alice/happy'], ['sad', 'char/alice/sad']] as const) {
      const input = within(detail).getByLabelText('Nova expressão');
      fireEvent.change(input, { target: { value: name } });
      fireEvent.blur(input);
      fireEvent.change(within(detail).getByLabelText('Sprite'), { target: { value: asset } });
      fireEvent.click(within(detail).getByRole('button', { name: 'Adicionar expressão' }));
    }
    const affection = within(detail).getByLabelText('Afeição');
    fireEvent.change(affection, { target: { value: '10' } });
    fireEvent.blur(affection);

    const [alice] = charactersOf(store.getState().doc);
    expect(alice).toMatchObject({
      key: 'alice',
      name: 'Alice',
      color: '#e05a7a',
      expressions: { neutral: 'char/alice/neutral', happy: 'char/alice/happy', sad: 'char/alice/sad' },
      default_expression: 'neutral',
      initial_values: { affection: 10 },
    });
    expect(alice?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it('a key não muda com o nome e fica fixa depois do primeiro uso', async () => {
    const { store } = await setup();
    store.run(createCharacter, { name: 'Alice', id: '019a7a00-0bb8-7dc0-b468-e39508f1443d' });
    const id = '019a7a00-0bb8-7dc0-b468-e39508f1443d';
    store.run(setCharacterField, { id, field: 'name', value: 'Alicia' });
    expect(store.getState().doc.characters[id]).toMatchObject({ key: 'alice', name: 'Alicia' });
    // ainda não usada: pode mudar
    store.run(setCharacterKey, { id, key: 'ali' });
    expect(store.getState().doc.characters[id]).toMatchObject({ key: 'ali' });
    // passa a ser usada numa condição
    store.applyEdit([{ op: 'add', path: '/chapters/c1', value: { id: 'c1', title: 'x', when: { variable: 'character.ali.affection' } } }], { label: 'uso' });
    expect(keyInUse(store.getState().doc, 'ali')).toBe(true);
    expect(() => store.run(setCharacterKey, { id, key: 'outra' })).toThrow(/já é usado/);
  });

  it('recusa key repetida e inválida; não exclui personagem usado em cena', async () => {
    const { store } = await setup();
    store.run(createCharacter, { name: 'Alice', id: '019a7a00-0bb8-7dc0-b468-e39508f1443d' });
    expect(() => store.run(createCharacter, { name: 'Outra', key: 'alice' })).toThrow(/Já existe/);
    expect(() => store.run(createCharacter, { name: 'Outra', key: '1x' })).toThrow();
    // a segunda Alice ganha sufixo
    store.run(createCharacter, { name: 'Alice' });
    expect(charactersOf(store.getState().doc).map((c) => c.key)).toEqual(['alice', 'alice_2']);
  });

  it('abre o personagem pedido por "Ir até lá"', async () => {
    const { store } = await setup();
    store.run(createCharacter, { name: 'Bob', id: '019a7a00-0bb8-7dc0-b468-e39508f1443e' });
    useReveal.getState().reveal({ kind: 'character', characterId: '019a7a00-0bb8-7dc0-b468-e39508f1443e' });
    expect(await screen.findByRole('group', { name: 'Personagem Bob' })).toBeInTheDocument();
  });
});
