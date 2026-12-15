export interface PaletteCommand {
  id: string;
  label: string;
  /** Grupo mostrado ao lado (p. ex. "Ir para", "Painéis"). */
  group: string;
  run: () => void;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Comandos cujo nome (ou grupo) contém todas as palavras digitadas, sem acento nem maiúsculas; os que começam pelo texto vêm primeiro. */
export function filterCommands(commands: readonly PaletteCommand[], query: string, limit = 50): PaletteCommand[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands.slice(0, limit);
  const hits = commands.filter((c) => {
    const hay = fold(`${c.group} ${c.label}`);
    return words.every((w) => hay.includes(w));
  });
  const first = fold(query).trim();
  const starts = (c: PaletteCommand): number => (fold(c.label).startsWith(first) ? 0 : 1);
  return hits.sort((a, b) => starts(a) - starts(b)).slice(0, limit);
}
