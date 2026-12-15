#!/usr/bin/env node
import { formatSummary, summarizeProject } from '../project/summary.js';
import { runSignProfile, SIGN_PROFILE_USAGE } from '../build/signing-cli.js';
import { runSaveKey, SAVE_KEY_USAGE } from '../build/savekey-cli.js';
import { BUILD_USAGE, EXPORT_USAGE, runBuild, runExport, runStage, STAGE_USAGE } from '../build/cli.js';
import { runCompile } from '../bundle/cli.js';
import { runGithubToken } from '../plugins/credentials.js';
import { runValidate } from '../validate/cli.js';
import { CLI_VERSION } from '../version.js';

const USAGE = `uso: vnstudio <comando>

  info <pasta>                         resume as cenas e as variáveis de um projeto de VN
  validate [--export] [--json] <pasta> [<plugin>...]
                                       confere o projeto (Data Model §11, UI Spec §11)
  stage <pasta> --out <staging> [--plugin <pasta>...]
                                       monta o Build Staging (Build System §4)
  export <staging> [--platform ...] [--out <pasta>] [--godot <caminho>]
                                       exporta o staging por plataforma e monta as entregas (BS §7)
  build <pasta> [--platform ...] [--out <pasta>] [--debug] [--offline] [--json] ...
                                       gera o jogo de ponta a ponta, com manifesto e relatório (BS §3, §9, §11)
  save-key export|import|status ...
                                       exporta, importa ou confere a chave de saves (.vnkey, BS §8.1)
  sign-profile set|list|remove ...
                                       perfis de assinatura de código no cofre do sistema (BS §3 passo 9)
  github-token                         imprime o token de leitura do GitHub (VNSTUDIO_GITHUB_TOKEN ou o chaveiro); sai com 1 se não houver
  compile [--edition standard|censored] [--stage] <pasta> <saída> [<plugin>...]
                                       gera o bundle (BS §5.1, §5.3, §5.4)
  --version                            versão da CLI
`;

const [cmd, ...args] = process.argv.slice(2);

if (cmd === '--version' || cmd === '-v') {
  console.log(CLI_VERSION);
} else if (cmd === 'info' && args[0]) {
  console.log(formatSummary(await summarizeProject(args[0])));
} else if (cmd === 'stage') {
  process.exitCode = args.includes('--help') ? (console.log(STAGE_USAGE), 0) : await runStage(args);
} else if (cmd === 'export') {
  process.exitCode = args.includes('--help') ? (console.log(EXPORT_USAGE), 0) : await runExport(args);
} else if (cmd === 'build') {
  process.exitCode = args.includes('--help') ? (console.log(BUILD_USAGE), 0) : await runBuild(args);
} else if (cmd === 'save-key') {
  process.exitCode = args.includes('--help') ? (console.log(SAVE_KEY_USAGE), 0) : await runSaveKey(args);
} else if (cmd === 'sign-profile') {
  process.exitCode = args.includes('--help') ? (console.log(SIGN_PROFILE_USAGE), 0) : await runSignProfile(args);
} else if (cmd === 'github-token') {
  process.exitCode = await runGithubToken();
} else if (cmd === 'validate') {
  process.exitCode = runValidate(args);
} else if (cmd === 'compile') {
  process.exitCode = runCompile(args);
} else {
  console.error(USAGE);
  process.exitCode = cmd === undefined || cmd === '--help' || cmd === '-h' ? 0 : 2;
}
