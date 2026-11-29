/**
 * Preview real (M6-14, PP §1.2, Req §11.2): o `PreviewSession` do Studio fala com o Godot e o
 * `runtime-preview.pck` de verdade, pelo mesmo `WindowTransport` do app. Só roda com `VNSTUDIO_GODOT` e
 * `VNSTUDIO_PREVIEW_PCK` (a CI `studio-preview-real.yml` os gera); sem eles o arquivo é pulado.
 *
 * Aceite da issue #102:
 *  - editar uma fala da demo chega ao runtime em < 100 ms (p95), medido do `update` ao `preview.reload` respondido;
 *  - a janela abre com o depurador remoto: com `--remote-debug` o Godot conecta na porta do modo desenvolvedor.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProjectInput } from '../../../cli/src/bundle/input';
import { toEvaluation } from '../../src/availability/feed';
import { runtimeArgs } from './args';
import { NodeFs } from './node-fs';
import { COMPILE_BASE } from '../testing';
import { readProjectInput } from '../project-input';
import { PreviewSession } from '../session';
import { windowUrls } from '../urls';
import { WindowTransport } from '../window-transport';

const GODOT = process.env.VNSTUDIO_GODOT;
const PCK = process.env.VNSTUDIO_PREVIEW_PCK;
const ready = Boolean(GODOT && PCK);
const P95_BUDGET_MS = 100;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

function firstDialogue(input: ProjectInput): { text?: string } {
  for (const scene of input.scenes) {
    const node = (scene.nodes as { text?: string }[]).find((n) => typeof n.text === 'string');
    if (node) return node;
  }
  throw new Error('a demo não tem fala');
}

function edited(input: ProjectInput, text: string): ProjectInput {
  const copy = structuredClone(input);
  firstDialogue(copy).text = text;
  return copy;
}

const percentile = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!;
};

describe.skipIf(!ready)('Preview real no Studio (M6-14)', () => {
  const fs = new NodeFs();
  let dir = '';
  let root = '';
  let child: ChildProcess | null = null;
  let session: PreviewSession | null = null;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'vnstudio-preview-'));
    root = join(dir, 'demo').replace(/\\/g, '/');
    await cp(join(COMPILE_BASE, 'demo-project'), root, { recursive: true });
    const plugin = join(dir, 'fishing-plugin').replace(/\\/g, '/');
    await cp(join(COMPILE_BASE, 'fishing-plugin'), plugin, { recursive: true });

    const port = await freePort();
    const token = 'a1'.repeat(32);
    child = spawn(GODOT!, ['--headless', ...runtimeArgs(PCK!, root, port, token, false)], { stdio: 'ignore' });
    const transport = new WindowTransport({ port, alive: async () => child !== null && child.exitCode === null, connectTimeoutMs: 30_000 });
    session = new PreviewSession({ fs, root, transport, urls: windowUrls(root), token });
    await session.open(() => readProjectInput(fs, root, { pluginDirs: [plugin] }));
  }, 90_000);

  afterAll(async () => {
    session?.dispose();
    child?.kill();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('abre a sessão com o runtime nativo e carrega o projeto', () => {
    const snap = session!.getSnapshot();
    expect(snap.status).toBe('ready');
    expect(snap.hello?.protocol.split('.')[0]).toBe('1');
    expect(snap.contentHash).toMatch(/^sha256-/);
  });

  it('a janela abre com o depurador remoto (modo desenvolvedor)', async () => {
    // O "editor do Godot": um servidor TCP que espera o runtime conectar em --remote-debug (Plugin SDK §12.3).
    // Sem o protocolo do editor o runtime fica esperando o aperto de mão, por isso é uma instância à parte.
    const debugPort = await freePort();
    let server: Server | null = null;
    const connected = new Promise<void>((resolve) => {
      server = createServer((socket) => {
        socket.on('error', () => undefined);
        resolve();
      });
      server.listen(debugPort, '127.0.0.1');
    });
    const port = await freePort();
    const dev = spawn(GODOT!, ['--headless', ...runtimeArgs(PCK!, root, port, 'b2'.repeat(32), false, debugPort)], { stdio: 'ignore' });
    try {
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('o runtime não conectou no depurador remoto')), 20_000));
      await expect(Promise.race([connected, timeout])).resolves.toBeUndefined();
    } finally {
      dev.kill();
      (server as Server | null)?.close();
    }
  });

  it('editar uma fala chega ao runtime em < 100 ms (p95)', async () => {
    const input = await readProjectInput(fs, root, { pluginDirs: [join(dir, 'fishing-plugin').replace(/\\/g, '/')] });
    await session!.start().catch(() => undefined);
    const samples: number[] = [];
    const runs = 30; // abaixo das 50 recargas que pedem a conferência completa (PP §3)
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      const out = await session!.update(edited(input, `Fala editada ${i}`));
      const ms = performance.now() - t0;
      expect(out.kind, JSON.stringify(out)).toBe('incremental');
      if (i > 0) samples.push(ms); // a primeira aquece o JIT do GDScript e o disco
    }
    const p95 = percentile(samples, 0.95);
    const line = `Recarga incremental de uma fala: p50 = ${percentile(samples, 0.5).toFixed(1)} ms, p95 = ${p95.toFixed(1)} ms, máx = ${Math.max(...samples).toFixed(1)} ms (orçamento ${P95_BUDGET_MS} ms)`;
    // Console do vitest pode ficar escondido na CI: o resumo do job também recebe a linha.
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
    process.stderr.write(`${line}\n`);
    expect(p95).toBeLessThan(P95_BUDGET_MS);
  }, 60_000);

  it('o modo stream liga e desliga no runtime real (Req §11.2)', async () => {
    await session!.setContentFilter(true);
    expect(session!.getSnapshot().contentFilter).toBe(true);
    await session!.setContentFilter(false);
    expect(session!.getSnapshot().contentFilter).toBe(false);
  });

  it('o painel de disponibilidade recebe a avaliação do Scheduler real (M6-12)', async () => {
    const evaluation = await session!.explainSelection();
    // A forma que `toEvaluation` do painel aceita: contagem, capítulo e candidatas.
    expect(toEvaluation(evaluation as unknown as Record<string, unknown>), JSON.stringify(evaluation)).not.toBeNull();
    expect(evaluation.candidates.length).toBeGreaterThan(0);
  });

  it('a conferência periódica (recarga completa) é aceita pelo runtime', async () => {
    const input = await readProjectInput(fs, root, { pluginDirs: [join(dir, 'fishing-plugin').replace(/\\/g, '/')] });
    const out = await session!.reloadAll(input, 'teste');
    expect(out.kind).toBe('full');
  });
});
