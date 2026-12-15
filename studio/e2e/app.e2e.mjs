// E2E do app empacotado (F7.1, #333): abre o binário de verdade via `tauri-driver` e percorre o caminho principal do autor.
// Uso: `npm run test:e2e -w @vnstudio/studio` (com `tauri-driver` rodando em :4444; o job da CI o inicia).
import assert from 'node:assert/strict';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Key, Session } from './webdriver.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const exe = process.env.VNSTUDIO_APP ?? resolve(here, '../src-tauri/target/release', process.platform === 'win32' ? 'vn-studio.exe' : 'vn-studio');
const example = resolve(here, '../../docs/specs/examples/demo-project');
const RECENTS_KEY = 'vnstudio.recentProjects';
const MARK = 'Texto escrito pelo E2E';

async function filesUnder(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await filesUnder(p)));
    else out.push(p);
  }
  return out;
}

describe('Studio empacotado', { timeout: 180000 }, () => {
  let s;
  let work;
  let project;

  before(async () => {
    assert.ok(existsSync(exe), `binário não encontrado: ${exe} (rode "npx tauri build --no-bundle" antes)`);
    work = await mkdtemp(join(tmpdir(), 'vnstudio-e2e-'));
    project = join(work, 'demo');
    await cp(example, project, { recursive: true });
    try {
      s = await Session.start(exe);
    } catch (e) {
      console.error(`falha ao iniciar a sessão WebDriver: ${e.message}`);
      throw e;
    }
  });

  after(async () => {
    await s?.stop();
    if (work) await rm(work, { recursive: true, force: true });
  });

  it('abre no gerenciador de projetos', async () => {
    await s.until('formulário de novo projeto', () => s.exists('form[aria-label="New project"]'));
  });

  it('abre um projeto pelos recentes e mostra Início e as abas dos editores', async () => {
    await s.script('localStorage.setItem(arguments[0], arguments[1])', RECENTS_KEY, JSON.stringify([{ root: project, title: 'Demo' }]));
    await s.refresh();
    const recent = await s.until('projeto recente', async () => (await s.exists('.pm-recent')) && s.find('.pm-recent'));
    await recent.click();
    // as abas dos editores aparecem quando o documento termina de carregar do disco
    await s.until('abas dos editores', () => s.exists('[role="tab"][data-tab="scenes"]'));
    const tabs = await s.script('return [...document.querySelectorAll("[role=tablist] [role=tab]")].map((t) => t.textContent)');
    assert.ok(tabs.length >= 8, `abas: ${tabs.join(', ')}`);
  });

  it('abre o editor de cenas e edita uma fala; o texto chega ao disco', async () => {
    await (await s.find('[role="tab"][data-tab="scenes"]')).click();
    await s.until('lista de cenas', () => s.exists('.se-row'));
    await (await s.find('.se-row')).click();
    const box = await s.until('campo de texto da fala', async () => (await s.exists('.se-inline textarea')) && s.find('.se-inline textarea'));
    await box.clear();
    await box.type(MARK);
    await s.until('gravação concluída', async () => (await (await s.find('.save-indicator')).attr('data-status')) === 'saved', 20000);
    const hit = await s.until('texto no disco', async () => {
      for (const f of await filesUnder(project)) if (f.endsWith('.json') && (await readFile(f, 'utf8')).includes(MARK)) return f;
      return null;
    });
    assert.ok(hit);
  });

  it('a paleta de comandos abre com Ctrl+K e leva a outro editor', async () => {
    await s.chord(Key.CONTROL, 'k');
    const input = await s.until('paleta', () => s.exists('.palette input').then((ok) => ok && s.find('.palette input')));
    await input.type('variables');
    await s.chord(Key.ENTER);
    await s.until('aba Variáveis ativa', async () => (await (await s.find('[role="tab"][data-tab="variables"]')).attr('aria-selected')) === 'true');
  });

  it('o painel Problemas abre na doca', async () => {
    const button = await s.script('const b = [...document.querySelectorAll(".dock-bar button")].find((x) => /Problems/.test(x.textContent)); b?.click(); return Boolean(b)');
    assert.equal(button, true);
    await s.until('doca aberta', async () => (await s.script('return [...document.querySelectorAll(".dock-bar button")].some((x) => x.getAttribute("aria-pressed") === "true")')) === true);
  });
});
