/// <reference types="node" />
// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commitNamedPoint, createGitClient, describeConflict, type GitClient, type GitRun } from './git';

let base: string;
const sh = (cwd: string, args: string[]) =>
  new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile('git', ['-c', 'user.name=Autor', '-c', 'user.email=a@example.com', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd }, (error, stdout, stderr) =>
      resolve({ code: error ? ((error as { code?: number }).code ?? 1) : 0, stdout, stderr }),
    );
  });

const runIn = (cwd: string): GitRun => (args) => sh(cwd, args);
const clientFor = (cwd: string): GitClient => createGitClient(runIn(cwd), async (p) => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : null));
const write = (cwd: string, rel: string, text: string) => {
  mkdirSync(dirname(join(cwd, rel)), { recursive: true });
  writeFileSync(join(cwd, rel), text);
};
const read = (cwd: string, rel: string) => readFileSync(join(cwd, rel), 'utf8');
const scene = (title: string, text: string) => `${JSON.stringify({ id: 's1', title, nodes: [{ id: 'n1', text }] }, null, 2)}\n`;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'vnstudio-git-'));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

async function twoAuthors() {
  const remote = join(base, 'remote.git');
  mkdirSync(remote);
  await sh(remote, ['init', '--bare']);
  const a = join(base, 'a');
  mkdirSync(a);
  await sh(a, ['init']);
  await sh(a, ['remote', 'add', 'origin', remote]);
  write(a, 'scenes/ch01/praia.json', scene('Praia', 'Oi'));
  write(a, 'scenes/ch01/festa.json', scene('Festa', 'Olá'));
  write(a, 'characters/alice.json', `${JSON.stringify({ id: 'c1', key: 'alice' })}\n`);
  const ga = clientFor(a);
  await ga.commit('Versão inicial');
  await ga.push();
  const b = join(base, 'b');
  await sh(base, ['clone', remote, b]);
  return { a, b, ga: ga, gb: clientFor(b) };
}

describe('Git opcional', () => {
  it('fora de um repositório o Studio não vê Git', async () => {
    const plain = join(base, 'plain');
    mkdirSync(plain);
    const git = clientFor(plain);
    expect(await git.isRepo()).toBe(false);
    expect(await commitNamedPoint(git, 'Versão enviada para revisão')).toBeNull();
  });

  it('ponto nomeado vira commit, e sem mudança não cria commit vazio', async () => {
    const { a, ga } = await twoAuthors();
    expect(await ga.isRepo()).toBe(true);
    write(a, 'scenes/ch01/praia.json', scene('Praia', 'Mudou'));
    const sha = await commitNamedPoint(ga, 'Versão enviada para revisão');
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect((await sh(a, ['log', '-1', '--format=%s'])).stdout.trim()).toBe('Versão enviada para revisão');
    expect(await commitNamedPoint(ga, 'De novo')).toBeNull();
  });

  it('Enviar e Receber: mudanças em entidades diferentes juntam sem conflito', async () => {
    const { a, b, ga, gb } = await twoAuthors();
    write(a, 'scenes/ch01/praia.json', scene('Praia', 'Do autor A'));
    await ga.commit('A mexeu na praia');
    await ga.push();
    write(b, 'scenes/ch01/festa.json', scene('Festa', 'Do autor B'));
    expect(await gb.receive()).toEqual({ status: 'merged' });
    expect(read(b, 'scenes/ch01/praia.json')).toContain('Do autor A');
    expect(read(b, 'scenes/ch01/festa.json')).toContain('Do autor B');
    await gb.push();
    expect(await ga.receive()).toEqual({ status: 'merged' });
    expect(read(a, 'scenes/ch01/festa.json')).toContain('Do autor B');
    expect(await ga.receive()).toEqual({ status: 'up-to-date' });
  });

  it('conflito por entidade: mostra a cena pelo nome e cada uma é resolvida por escolha', async () => {
    const { a, b, ga, gb } = await twoAuthors();
    write(a, 'scenes/ch01/praia.json', scene('Praia', 'Versão de A'));
    write(a, 'characters/alice.json', `${JSON.stringify({ id: 'c1', key: 'alice', name: 'Alice A' })}\n`);
    write(a, 'scenes/ch01/festa.json', scene('Festa', 'Festa de A'));
    await ga.commit('A');
    await ga.push();
    write(b, 'scenes/ch01/praia.json', scene('Praia', 'Versão de B'));
    write(b, 'characters/alice.json', `${JSON.stringify({ id: 'c1', key: 'alice', name: 'Alice B' })}\n`);

    const result = await gb.receive();
    expect(result.status).toBe('conflicts');
    if (result.status !== 'conflicts') return;
    const byPath = Object.fromEntries(result.conflicts.map((c) => [c.path, c]));
    expect(Object.keys(byPath).sort()).toEqual(['characters/alice.json', 'scenes/ch01/praia.json']);
    expect(byPath['scenes/ch01/praia.json']).toMatchObject({ kind: 'scene', label: 'Praia' });
    expect(byPath['characters/alice.json']).toMatchObject({ kind: 'character', label: 'Alice B' });
    // o que não conflita já entrou
    expect(read(b, 'scenes/ch01/festa.json')).toContain('Festa de A');
    // terminar com conflito pendente é recusado
    await expect(gb.finishReceive()).rejects.toThrow(/conflitos/);
    // reabrir o Receber no meio devolve os mesmos conflitos
    expect((await gb.receive()).status).toBe('conflicts');

    await gb.resolve('scenes/ch01/praia.json', 'theirs');
    await gb.resolve('characters/alice.json', 'mine');
    await gb.finishReceive();

    expect(read(b, 'scenes/ch01/praia.json')).toContain('Versão de A');
    expect(JSON.parse(read(b, 'characters/alice.json')).name).toBe('Alice B');
    expect((await sh(b, ['status', '--porcelain'])).stdout.trim()).toBe('');
    await gb.push();
    expect(await ga.receive()).toEqual({ status: 'merged' });
    expect(JSON.parse(read(a, 'characters/alice.json')).name).toBe('Alice B');
  });

  it('abortar o Receber devolve o projeto ao estado de antes', async () => {
    const { a, b, ga, gb } = await twoAuthors();
    write(a, 'scenes/ch01/praia.json', scene('Praia', 'A'));
    await ga.commit('A');
    await ga.push();
    write(b, 'scenes/ch01/praia.json', scene('Praia', 'B'));
    expect((await gb.receive()).status).toBe('conflicts');
    await gb.abortReceive();
    expect(read(b, 'scenes/ch01/praia.json')).toContain('"B"');
    expect(await gb.pendingConflicts()).toEqual([]);
  });

  it('describeConflict usa o título, o nome ou a chave', () => {
    expect(describeConflict('scenes/a.json', '{"title":"Praia"}').label).toBe('Praia');
    expect(describeConflict('characters/a.json', '{"key":"alice"}')).toMatchObject({ kind: 'character', label: 'alice' });
    expect(describeConflict('scenes/a.json', '<<<<<<< HEAD')).toMatchObject({ kind: 'scene', label: 'scenes/a.json' });
    expect(describeConflict('theme.json', null).kind).toBe('project');
  });
});
