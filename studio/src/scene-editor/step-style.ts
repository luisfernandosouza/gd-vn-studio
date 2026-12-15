import type { CSSProperties } from 'react';

/**
 * Cor e ícone de cada tipo de passo (F5.4, #318), iguais no Roteiro e no Grafo. A cor nunca é a única pista: o nome do tipo
 * continua escrito ao lado do ícone.
 */
const STYLES: Record<string, { icon: string; hue: number }> = {
  line: { icon: '💬', hue: 210 },
  choice: { icon: '🔀', hue: 35 },
  effects: { icon: '✨', hue: 280 },
  branch: { icon: '🔱', hue: 20 },
  jump: { icon: '↪', hue: 0 },
  background: { icon: '🖼', hue: 150 },
  interact: { icon: '👆', hue: 175 },
  show: { icon: '🧍', hue: 190 },
  hide: { icon: '🫥', hue: 230 },
  audio: { icon: '🔊', hue: 320 },
  wait: { icon: '⏱', hue: 60 },
  emit: { icon: '📣', hue: 100 },
  plugin: { icon: '🧩', hue: 255 },
  end: { icon: '🏁', hue: 350 },
};

export const stepIcon = (type: string): string => STYLES[type]?.icon ?? '•';

/** Variável CSS `--step-hue` do tipo, para as regras `.se-type`/`.se-card`. */
export const stepStyle = (type: string): CSSProperties => ({ ['--step-hue' as string]: STYLES[type]?.hue ?? 0 });
