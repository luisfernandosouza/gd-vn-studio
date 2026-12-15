import { joinPath, type ProjectFs } from '../project-manager/fs';
import { EDITOR_DIR } from '../project-manager/layout';

/** Onde os erros ficam gravados: dentro de `.vnstudio/`, que o `.gitignore` do projeto já ignora (F6.6, #332). */
export const LOG_FILE = `${EDITOR_DIR}/logs/studio.log`;
/** Tamanho máximo do arquivo; passando disso, as entradas mais antigas saem (o log não cresce sem parar). */
export const LOG_MAX_CHARS = 200_000;
const SEPARATOR = '\n' + '='.repeat(60) + '\n';
const MAX_BUFFERED = 50;

let target: { fs: ProjectFs; root: string } | null = null;
let buffered: string[] = [];
let queue: Promise<void> = Promise.resolve();

/** Mantém só as entradas mais recentes que cabem em `max` caracteres (corta sempre numa entrada inteira). */
export function trimLog(text: string, max = LOG_MAX_CHARS): string {
  if (text.length <= max) return text;
  const entries = text.split(SEPARATOR);
  let kept = entries.pop() ?? '';
  while (entries.length > 0) {
    const next = entries[entries.length - 1] as string;
    if (kept.length + SEPARATOR.length + next.length > max) break;
    kept = `${entries.pop() as string}${SEPARATOR}${kept}`;
  }
  return kept.length > max ? kept.slice(kept.length - max) : kept;
}

function append(t: { fs: ProjectFs; root: string }, entries: string[]): void {
  const path = joinPath(t.root, LOG_FILE);
  queue = queue
    .then(async () => {
      const old = (await t.fs.exists(path)) ? await t.fs.readText(path) : '';
      const next = [old, ...entries].filter((x) => x !== '').join(SEPARATOR);
      await t.fs.writeText(path, trimLog(next));
    })
    .catch(() => undefined); // gravar o log nunca pode derrubar o editor que já está quebrado
}

/**
 * Liga o log ao projeto aberto: a partir daqui os erros vão para `.vnstudio/logs/studio.log`, e os que aconteceram
 * antes de abrir (guardados na memória) são gravados agora. Devolve a função que desliga (ao fechar o projeto).
 */
export function attachErrorLog(fs: ProjectFs, root: string): () => void {
  const mine = { fs, root };
  target = mine;
  if (buffered.length > 0) {
    append(mine, buffered);
    buffered = [];
  }
  return () => {
    if (target === mine) target = null;
  };
}

/** Registra um erro. Devolve o caminho do arquivo quando há projeto aberto; sem projeto, guarda na memória e devolve `null`. */
export function logError(details: string): string | null {
  if (!target) {
    buffered = [...buffered, details].slice(-MAX_BUFFERED);
    return null;
  }
  append(target, [details]);
  return joinPath(target.root, LOG_FILE);
}

/** Espera as gravações pendentes (testes e fechamento). */
export function flushErrorLog(): Promise<void> {
  return queue;
}

/** `JSON.stringify` que não lança (referência circular, BigInt): o log nunca pode ser a causa de um novo erro. */
function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** Erros fora do React (promessas rejeitadas, exceções em eventos) também vão para o log. */
export function installGlobalErrorLog(win: Window = window): () => void {
  const describe = (kind: string, reason: unknown): string => {
    const e = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : safeStringify(reason));
    return [`Visual Novel Studio — ${kind}`, `${e.name}: ${e.message}`, '', e.stack ?? '(no stack)', '', new Date().toISOString()].join('\n');
  };
  const onError = (ev: ErrorEvent): void => void logError(describe('window.onerror', ev.error ?? ev.message));
  const onRejection = (ev: PromiseRejectionEvent): void => void logError(describe('unhandledrejection', ev.reason));
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  return () => {
    win.removeEventListener('error', onError);
    win.removeEventListener('unhandledrejection', onRejection);
  };
}
