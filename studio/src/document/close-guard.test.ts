/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MemoryFs } from '../project-manager/memory-fs';
import { openProject } from '../project-manager/open';
import { flushPending, handleCloseRequest } from './close-guard';
import { loadLogicalDocument } from './logical-document';
import { createDocumentStore } from './store';

const DEMO = resolve(__dirname, '../../../docs/specs/examples/demo-project');

function copyDir(fs: MemoryFs, from: string, to: string) {
  for (const name of readdirSync(from)) {
    const p = join(from, name);
    if (statSync(p).isDirectory()) copyDir(fs, p, `${to}/${name}`);
    else if (name !== 'SOURCE.json') fs.files.set(`${to}/${name}`, readFileSync(p, 'utf8'));
  }
}

async function demoStore() {
  const fs = new MemoryFs();
  copyDir(fs, DEMO, '/demo');
  for (const f of [...fs.files.keys()]) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) fs.dirs.add(parts.slice(0, i).join('/'));
  }
  const result = await openProject(fs, '/demo');
  if (result.status !== 'opened') throw new Error('demo não abriu');
  const { doc, disk } = await loadLogicalDocument(fs, result.project);
  // Atrasos longos: só a gravação pedida ao fechar roda durante o teste.
  const store = createDocumentStore({ fs, root: '/demo', doc, disk, saveDelayMs: 60_000, retryDelayMs: 60_000 });
  return { fs, store };
}

describe('gravar ao fechar a janela (F1.1, #261)', () => {
  it('editar e fechar logo em seguida grava a edição sem perguntar nada (20 vezes)', async () => {
    const { fs, store } = await demoStore();
    const confirm = vi.fn(async () => true);
    for (let i = 0; i < 20; i++) {
      store.applyEdit([{ op: 'add', path: '/project/title', value: `Rápido ${i}` }]);
      expect(store.getState().saveStatus).toBe('dirty');
      expect(await handleCloseRequest(confirm, store)).toBe(true);
      expect(fs.files.get('/demo/project.json')).toContain(`Rápido ${i}`);
      expect(store.getState().saveStatus).toBe('saved');
    }
    expect(confirm).not.toHaveBeenCalled();
  });

  it('sem projeto aberto, fecha direto', async () => {
    const confirm = vi.fn(async () => false);
    expect(await handleCloseRequest(confirm, null)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('gravação que falha pergunta antes de fechar; "Manter aberto" cancela o fechamento', async () => {
    const { fs, store } = await demoStore();
    fs.writeText = async () => {
      throw new Error('disco cheio');
    };
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Perdível' }]);
    const stay = vi.fn(async () => false);
    expect(await handleCloseRequest(stay, store)).toBe(false);
    expect(stay).toHaveBeenCalledWith('disco cheio');
    const quit = vi.fn(async () => true);
    expect(await handleCloseRequest(quit, store)).toBe(true);
    expect(store.getState().saveStatus).toBe('error');
  });

  it('gravação que não termina vira aviso de demora, sem travar o fechamento', async () => {
    const { fs, store } = await demoStore();
    fs.writeText = () => new Promise<void>(() => undefined);
    store.applyEdit([{ op: 'add', path: '/project/title', value: 'Lento' }]);
    const problem = await flushPending(store, 20);
    expect(problem).toMatch(/too long|demorando/);
  });
});
