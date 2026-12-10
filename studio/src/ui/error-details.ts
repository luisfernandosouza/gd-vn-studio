/** Texto para "Copiar detalhes": o que um relato de defeito precisa, sem dados do projeto. */
export function errorDetails(scope: string, error: Error, componentStack: string): string {
  const lines = [
    `Visual Novel Studio — ${scope}`,
    `${error.name}: ${error.message}`,
    '',
    error.stack ?? '(no stack)',
  ];
  if (componentStack.trim()) lines.push('', 'Component stack:', componentStack.trim());
  if (typeof navigator !== 'undefined') lines.push('', navigator.userAgent);
  lines.push(new Date().toISOString());
  return lines.join('\n');
}
