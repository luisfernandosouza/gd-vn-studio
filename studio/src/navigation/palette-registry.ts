import type { PaletteCommand } from './palette-filter';

type Source = () => PaletteCommand[];
const sources = new Map<string, Source>();

/** Quem tem ações a oferecer (o app, o projeto aberto) as registra aqui; a paleta junta todas ao abrir. Devolve a função que desfaz. */
export function registerCommands(key: string, source: Source): () => void {
  sources.set(key, source);
  return () => {
    if (sources.get(key) === source) sources.delete(key);
  };
}

export function allCommands(): PaletteCommand[] {
  return [...sources.values()].flatMap((s) => s());
}
