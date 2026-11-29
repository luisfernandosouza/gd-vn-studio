import { join, resolve } from 'node:path';
import { DependencyError } from '../plugins/errors.js';
import { fetchGet } from '../plugins/http.js';
import { doctor, installPlugin, linkPlugin, packagePlugin, runValidatePlugin, testPlugin } from './commands.js';
import { installGodot, installedGodot, PINNED_GODOT, resolveGodot, runProcess } from './godot.js';
import { findPluginProject } from './project.js';
import { createPlugin } from './scaffold.js';
import { deviceFlowLogin, fetchGithub, resolveGithubToken, type GithubClient } from './github.js';
import { publishPlugin, revokePlugin } from './publish.js';

export const VNPLUGIN_USAGE = `uso: vnplugin <comando> [opções]

  create <nome> [--id <publisher.nome>] [--namespace <ns>] [--targets runtime,editor]
                [--author <nome>] [--license <spdx>] [--dir <pasta>] [--embedded <projeto-de-VN>]
                                  gera o projeto de desenvolvimento (SDK §2.4); com --embedded, cria em
                                  plugins/<nome>/ do projeto e o registra em plugins.json e no lock
  doctor [--fix]                  versões do CLI, Node, Godot e Runtime SDK; --fix restaura o addon
  godot install | open            baixa o Godot ${PINNED_GODOT} (hash conferido) / abre o projeto com ele
  link <projeto-de-VN>            vincula o plugin ao projeto para depuração (SDK §12.3)
  validate [--project <pasta>] [--json]
                                  schema do manifesto e regras do SDK §12.2
  test [--filter <texto>] [--runtime|--editor]
                                  testes de runtime (Godot headless) e de editor
  package [--out <pasta>]         grava <id>-<versão>.vnplugin reprodutível e mostra o integrity
  install <fonte> [--project <pasta>] [--id <id>] [--version <faixa>]
                                  fonte: id do catálogo oficial, github:<owner>/<repo> (com --id),
                                  path:<pasta> ou um arquivo .vnplugin
  publish [--tag-prefix <prefixo>] [--repo <owner/repo>] [--dry-run]
                                  cria a Release do GitHub com o pacote (SDK §13.5, passos 1 a 3); exige árvore
                                  limpa, tag <prefixo><versão> no HEAD (padrão v; no monorepo,
                                  plugin-<namespace>-v), CHANGELOG, repository e testes verdes
  revoke <versão> --reason <texto> [--id <id>] [--dry-run]
                                  v1: só plugins oficiais; abre o pull request que marca a versão como revoked
                                  em catalog/official.json
  --version

Login no GitHub: GH_TOKEN, token do gh ou fluxo de dispositivo (VNSTUDIO_GITHUB_CLIENT_ID). Nada é gravado.

Opções comuns: --dir <pasta> (projeto do plugin, padrão: a pasta atual), --godot <executável>, --sdk <addon>.
Sai com 0 se tudo certo, 1 se algo falhou, 2 por uso errado.`;

interface Parsed {
  pos: string[];
  flags: Map<string, string | true>;
}

const WITH_VALUE = new Set(['--id', '--namespace', '--targets', '--author', '--license', '--dir', '--embedded', '--project', '--out', '--filter', '--godot', '--sdk', '--tag-prefix', '--repo', '--reason']);

function parse(args: string[], withVersion: boolean): Parsed {
  const pos: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (WITH_VALUE.has(a) || (withVersion && a === '--version')) {
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} precisa de um valor`);
      flags.set(a, v);
    } else if (a.startsWith('--')) flags.set(a, true);
    else pos.push(a);
  }
  return { pos, flags };
}

const str = (p: Parsed, f: string): string | undefined => {
  const v = p.flags.get(f);
  return typeof v === 'string' ? v : undefined;
};

export async function runVnplugin(argv: string[], out: (s: string) => void = console.log, err: (s: string) => void = console.error): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === undefined || cmd === '--help' || cmd === '-h') {
    out(VNPLUGIN_USAGE);
    return 0;
  }
  let p: Parsed;
  try {
    p = parse(rest, cmd === 'install');
  } catch (e) {
    err((e as Error).message);
    return 2;
  }
  const dir = str(p, '--dir') ?? process.cwd();
  const sdk = str(p, '--sdk');
  const godot = str(p, '--godot');
  try {
    switch (cmd) {
      case 'create': {
        const name = p.pos[0];
        if (!name || p.pos.length > 1) return usage(err);
        const targets = (str(p, '--targets') ?? 'runtime').split(',').map((t) => t.trim()) as ('runtime' | 'editor')[];
        if (targets.some((t) => t !== 'runtime' && t !== 'editor')) {
          err('--targets aceita runtime e editor');
          return 2;
        }
        const embedded = str(p, '--embedded');
        const created = await createPlugin({
          name,
          ...(str(p, '--id') ? { id: str(p, '--id')! } : {}),
          ...(str(p, '--namespace') ? { namespace: str(p, '--namespace')! } : {}),
          targets,
          ...(str(p, '--author') ? { author: str(p, '--author')! } : {}),
          ...(str(p, '--license') ? { license: str(p, '--license')! } : {}),
          ...(str(p, '--dir') ? { dir: str(p, '--dir')! } : {}),
          ...(embedded ? { embedded } : {}),
          ...(sdk ? { sdkDir: sdk } : {}),
        });
        out(`Plugin ${created.manifest.id} criado em ${created.root}`);
        out(embedded ? 'Registrado em plugins.json e plugin-lock.json do projeto.' : 'Próximos passos: `vnplugin test`, `vnplugin validate`, `vnplugin package`.');
        return 0;
      }
      case 'doctor': {
        const lines = await doctor(dir, p.flags.has('--fix'), sdk, godot);
        for (const l of lines) out(`${l.ok ? 'ok  ' : 'FALTA'} ${l.label}: ${l.value}${l.ok || !l.hint ? '' : ` (${l.hint})`}`);
        return lines.every((l) => l.ok) ? 0 : 1;
      }
      case 'godot': {
        const sub = p.pos[0];
        if (sub === 'install') {
          const exe = (await installedGodot()) ?? (await installGodot(fetchGet));
          out(`Godot ${PINNED_GODOT}: ${exe}`);
          return 0;
        }
        if (sub === 'open') {
          const proj = await findPluginProject(dir);
          return await runProcess(await resolveGodot(godot), ['--editor', '--path', proj.root], proj.root, true);
        }
        return usage(err);
      }
      case 'link': {
        if (p.pos.length !== 1) return usage(err);
        const proj = await findPluginProject(dir);
        const file = await linkPlugin(proj, p.pos[0]!);
        out(`${proj.manifest.id} vinculado em ${file}`);
        return 0;
      }
      case 'validate': {
        const proj = await findPluginProject(dir);
        const project = str(p, '--project');
        return await runValidatePlugin(proj, { json: p.flags.has('--json'), ...(project ? { project } : {}) }, out);
      }
      case 'test': {
        const proj = await findPluginProject(dir);
        const filter = str(p, '--filter');
        return await testPlugin(proj, {
          ...(godot ? { godot } : {}),
          ...(filter ? { filter } : {}),
          ...(p.flags.has('--runtime') ? { runtimeOnly: true } : {}),
          ...(p.flags.has('--editor') ? { editorOnly: true } : {}),
        });
      }
      case 'package': {
        const proj = await findPluginProject(dir);
        const v = await runValidatePlugin(proj, { json: false }, () => undefined);
        if (v !== 0) {
          err('o plugin tem erros; rode `vnplugin validate` e corrija antes de empacotar');
          return 1;
        }
        const r = await packagePlugin(proj, resolve(dir, str(p, '--out') ?? proj.root));
        out(`${r.file}\nintegrity: ${r.integrity}\ntamanho: ${r.bytes} bytes`);
        return 0;
      }
      case 'install': {
        const source = p.pos[0];
        if (!source || p.pos.length > 1) return usage(err);
        const project = resolve(str(p, '--project') ?? process.cwd());
        const range = str(p, '--version');
        const id = str(p, '--id');
        const r = await installPlugin({ projectDir: project, source, ...(id ? { id } : {}), ...(range ? { version: range } : {}) });
        out(`${r.id} ${r.version} instalado em ${join(project, 'plugins.json')} (origem ${r.source}); plugin-lock.json atualizado.`);
        return 0;
      }
      case 'publish': {
        const proj = await findPluginProject(dir);
        const prefix = str(p, '--tag-prefix');
        const repo = str(p, '--repo');
        await publishPlugin({
          project: proj,
          ...(prefix ? { tagPrefix: prefix } : {}),
          ...(repo ? { repo } : {}),
          ...(godot ? { godot } : {}),
          dryRun: p.flags.has('--dry-run'),
          client: () => githubClient(out),
          out,
        });
        return 0;
      }
      case 'revoke': {
        const version = p.pos[0];
        const reason = str(p, '--reason');
        if (!version || p.pos.length > 1 || reason === undefined) return usage(err);
        const id = str(p, '--id') ?? (await findPluginProject(dir)).manifest.id;
        await revokePlugin({ id, version, reason, dryRun: p.flags.has('--dry-run'), client: () => githubClient(out), out });
        return 0;
      }
      default:
        return usage(err);
    }
  } catch (e) {
    if (e instanceof DependencyError) {
      for (const i of e.issues) err(`ERRO: ${i.message}${i.details ? `\n      ${i.details}` : ''}`);
    } else err(`ERRO: ${(e as Error).message}`);
    return 1;
  }
}

async function githubClient(out: (s: string) => void): Promise<GithubClient> {
  const clientId = process.env.VNSTUDIO_GITHUB_CLIENT_ID?.trim();
  const token = await resolveGithubToken({
    ...(clientId
      ? { device: () => deviceFlowLogin({ clientId, prompt: (code, uri) => out(`Abra ${uri} e informe o código ${code} para autorizar a CLI.`) }) }
      : {}),
  });
  return fetchGithub(token);
}

function usage(err: (s: string) => void): number {
  err(VNPLUGIN_USAGE);
  return 2;
}
