import { useEffect } from 'react';
import { registerCommands } from './palette-registry';
import type { PaletteCommand } from './palette-filter';

/** Registra na paleta as ações de quem o renderiza, enquanto ele estiver na tela (a cada desenho, para que a lista nunca fique velha). */
export function CommandSource({ name, getCommands }: { name: string; getCommands: () => PaletteCommand[] }) {
  useEffect(() => registerCommands(name, getCommands));
  return null;
}
