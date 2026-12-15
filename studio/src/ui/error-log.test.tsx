import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18n } from '../i18n';
import { MemoryFs } from '../project-manager/memory-fs';
import { ErrorBoundary } from './ErrorBoundary';
import { LOG_FILE, LOG_MAX_CHARS, attachErrorLog, flushErrorLog, installGlobalErrorLog, logError, trimLog } from './error-log';

function Broken(): never {
  throw new Error('quebrou ao desenhar');
}

describe('log de erros em arquivo (F6.6, #332)', () => {
  afterEach(() => cleanup());

  it('um erro de editor é gravado em .vnstudio/logs/studio.log e o aviso diz onde', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18n.getState().setLocale('pt-BR');
    const fs = new MemoryFs();
    const detach = attachErrorLog(fs, '/proj');
    render(
      <ErrorBoundary scope="Editor de cenas">
        <Broken />
      </ErrorBoundary>,
    );
    await flushErrorLog();
    const text = await fs.readText(`/proj/${LOG_FILE}`);
    expect(text).toContain('Editor de cenas');
    expect(text).toContain('quebrou ao desenhar');
    expect(screen.getByText(/gravado em \/proj\/\.vnstudio\/logs\/studio\.log/)).toBeTruthy();
    detach();
  });

  it('erros anteriores à abertura do projeto ficam na memória e são gravados ao abrir', async () => {
    expect(logError('antes de abrir')).toBeNull();
    const fs = new MemoryFs();
    const detach = attachErrorLog(fs, '/proj');
    await flushErrorLog();
    expect(await fs.readText(`/proj/${LOG_FILE}`)).toContain('antes de abrir');
    detach();
  });

  it('as entradas se acumulam em ordem e o arquivo não passa do limite', async () => {
    const fs = new MemoryFs();
    const detach = attachErrorLog(fs, '/proj');
    logError('primeiro');
    logError('segundo');
    await flushErrorLog();
    const text = await fs.readText(`/proj/${LOG_FILE}`);
    expect(text.indexOf('primeiro')).toBeLessThan(text.indexOf('segundo'));
    for (let i = 0; i < 5; i++) logError(`${i} ${'x'.repeat(LOG_MAX_CHARS / 2)}`);
    await flushErrorLog();
    const after = await fs.readText(`/proj/${LOG_FILE}`);
    expect(after.length).toBeLessThanOrEqual(LOG_MAX_CHARS);
    expect(after).toContain('4 x');
    expect(after).not.toContain('primeiro');
    detach();
  });

  it('trimLog corta numa entrada inteira, mantendo as mais recentes', () => {
    const sep = '\n' + '='.repeat(60) + '\n';
    const log = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)].join(sep);
    const out = trimLog(log, 150);
    expect(out.startsWith('b')).toBe(true);
    expect(out.endsWith('c'.repeat(40))).toBe(true);
    expect(trimLog('curto', 150)).toBe('curto');
  });

  it('falha ao gravar o log não derruba nada', async () => {
    const fs = new MemoryFs();
    fs.writeText = () => Promise.reject(new Error('disco cheio'));
    const detach = attachErrorLog(fs, '/proj');
    logError('x');
    await expect(flushErrorLog()).resolves.toBeUndefined();
    detach();
  });

  it('exceções e promessas rejeitadas fora do React também vão para o log', async () => {
    const fs = new MemoryFs();
    const detach = attachErrorLog(fs, '/proj');
    const off = installGlobalErrorLog(window);
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('falha solta'), message: 'falha solta' }));
    const ev = new Event('unhandledrejection') as Event & { reason: unknown };
    ev.reason = new Error('promessa recusada');
    window.dispatchEvent(ev);
    await flushErrorLog();
    const text = await fs.readText(`/proj/${LOG_FILE}`);
    expect(text).toContain('falha solta');
    expect(text).toContain('promessa recusada');
    off();
    detach();
  });
});
