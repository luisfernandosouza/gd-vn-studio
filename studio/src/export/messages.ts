/**
 * Mensagens do assistente de exportação (Req §6, §7.2; Build System §13): o código `B0xx` que a CLI devolve
 * vira uma frase em linguagem simples; o texto técnico fica em "Detalhes".
 */
import { t } from '../i18n';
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
  const name = platform ? platformName(platform) : t('studio/export/this_platform');
  const x = (key: string, params?: Record<string, string>) => t(`studio/export/${key}`, params);
  switch (code) {
    case 'B001':
      return { text: x('b001', { name }), action: 'configure-templates' };
    case 'B002':
      return { text: x('b002'), action: 'none' };
    case 'B003':
      return { text: x('b003'), action: 'none' };
    case 'B004':
      return { text: x('b004'), action: 'configure-templates' };
    case 'B005':
      return { text: x('b005'), action: 'none' };
    case 'B006':
      return { text: x('b006'), action: 'none' };
    case 'B007':
      return { text: x('b007', { name }), action: 'none' };
    case 'B012':
      return { text: x('b012'), action: 'configure-templates' };
    case 'B013':
      return { text: `${x('b013')} ${rest.replace(/^Não há espaço suficiente no disco\.\s*/, '')}`.trim(), action: 'free-space' };
    case 'B014':
      return { text: x('b014'), action: 'none' };
    case 'B017':
      // Sem o programa do cofre (Linux sem `secret-tool`) não há chave a importar: o aviso é outro (#393).
      if (rest.includes('cofre do sistema indisponível')) return { text: x('b017_vault'), action: 'none' };
      return { text: x('b017'), action: 'import-key' };
    case 'B018':
      return { text: x('b018'), action: 'none' };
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
    return { text: t('studio/export/stop_errors'), detail: outcome.error, action: 'none' };
  }
  if (outcome.error.startsWith('erro interno')) {
    return { text: t('studio/export/stop_internal'), detail: outcome.error, action: 'none' };
  }
  const first = outcome.error.split('\n')[0]!;
  const f = explainLine(first);
  return { ...f, detail: outcome.error };
}
