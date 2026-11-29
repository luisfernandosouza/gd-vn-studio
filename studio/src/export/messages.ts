/**
 * Mensagens do assistente de exportação (Req §6, §7.2; Build System §13): o código `B0xx` que a CLI devolve
 * vira uma frase em linguagem simples; o texto técnico fica em "Detalhes".
 */
import type { BuildOutcome } from './io';

export type BuildAction = 'import-key' | 'fix-version' | 'configure-templates' | 'free-space' | 'none';

export interface Friendly {
  code?: string;
  /** Frase para o autor. */
  text: string;
  /** Texto técnico original, para "Detalhes". */
  detail: string;
  action: BuildAction;
}

const PLATFORM_NAMES: Record<string, string> = { windows: 'Windows', linux: 'Linux', macos: 'macOS', web: 'Web' };
export const platformName = (p: string): string => PLATFORM_NAMES[p] ?? p;

const CODE = /^(B\d{3})\b:?\s*/;

/** Frase simples para o código, com o texto da CLI como reserva (ela já traz o que não tem modelo aqui). */
function sentence(code: string, rest: string, platform?: string): { text: string; action: BuildAction } {
  const name = platform ? platformName(platform) : 'esta plataforma';
  switch (code) {
    case 'B001':
      return { text: `Para gerar o jogo para ${name} falta um arquivo de exportação do Godot. As outras plataformas continuam.`, action: 'configure-templates' };
    case 'B002':
      return { text: 'O arquivo de um plugin não é o mesmo que foi instalado. Reinstale o plugin pelo Gerenciador de plugins.', action: 'none' };
    case 'B003':
      return { text: 'Uma versão de plugin usada no jogo foi retirada pelo autor por um problema. Atualize o plugin ou confirme que quer usá-la mesmo assim.', action: 'none' };
    case 'B004':
      return { text: 'Não foi possível baixar os arquivos de exportação do Godot. Verifique a internet e tente de novo.', action: 'configure-templates' };
    case 'B005':
      return { text: 'Um arquivo de imagem ou som não pôde ser lido. Ele pode estar corrompido; exporte-o de novo no programa de origem.', action: 'none' };
    case 'B006':
      return { text: 'O jogo não conseguiu iniciar na verificação final. Veja os detalhes.', action: 'none' };
    case 'B007':
      return { text: `A geração do jogo para ${name} falhou. Veja os detalhes.`, action: 'none' };
    case 'B012':
      return { text: 'A criptografia do jogo está ligada, mas os templates personalizados não estão configurados ou são de outra versão do Godot. Configure os templates ou desligue a opção em Proteção › Avançado.', action: 'configure-templates' };
    case 'B013':
      return { text: `Não há espaço suficiente no disco. ${rest.replace(/^Não há espaço suficiente no disco\.\s*/, '')}`.trim(), action: 'free-space' };
    case 'B014':
      return { text: 'Este projeto pede uma versão diferente do motor do jogo. Atualize o Studio ou ajuste o projeto.', action: 'none' };
    case 'B017':
      return { text: 'A chave de saves deste projeto não está neste computador. Importe-a para que os saves dos jogadores continuem válidos.', action: 'import-key' };
    case 'B018':
      return { text: 'O pacote do jogo aponta para um arquivo fora dele. Gere o jogo de novo; se continuar, avise o suporte do Studio.', action: 'none' };
    default:
      return { text: rest, action: 'none' };
  }
}

/** Traduz uma linha `B0xx mensagem` (aviso do manifesto ou erro da CLI). */
export function explainLine(line: string, platform?: string): Friendly {
  const m = CODE.exec(line);
  if (!m) return { text: line, detail: line, action: 'none' };
  const code = m[1]!;
  const { text, action } = sentence(code, line.slice(m[0].length), platform);
  return { code, text, detail: line, action };
}

/** Por que o build parou antes do export, em palavras. `undefined` se não parou. */
export function explainStop(outcome: BuildOutcome): Friendly | undefined {
  if (!outcome.error) return undefined;
  if (outcome.exitCode === 1 && !CODE.test(outcome.error)) {
    return { text: 'O projeto tem erros que impedem de gerar o jogo. Corrija-os e tente de novo.', detail: outcome.error, action: 'none' };
  }
  if (outcome.error.startsWith('erro interno')) {
    return { text: 'O Studio teve um erro inesperado ao gerar o jogo. Veja os detalhes.', detail: outcome.error, action: 'none' };
  }
  const first = outcome.error.split('\n')[0]!;
  const f = explainLine(first);
  return { ...f, detail: outcome.error };
}
