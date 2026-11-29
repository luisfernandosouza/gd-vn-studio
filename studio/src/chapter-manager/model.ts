import type { Json } from '../scene-editor/nodes';

/**
 * Modelo do gerenciador de capítulos e cenas (M6-04): predefinições de agendamento (Req §3.2) e
 * rótulos de prioridade, sobre os metadados de Data Model §7 e §8.1.
 */
export type PresetId = 'manual' | 'once' | 'important' | 'repeat' | 'filler';

export interface Scheduling {
  mode?: 'scheduled' | 'manual';
  priority?: number;
  conditions?: Json[];
  max_plays?: number | null;
  cooldown?: number;
  exclusive_groups?: string[];
  weight?: number;
  order?: number;
}

/** Campos que cada predefinição fixa; o resto de `scheduling` (condições, grupos, peso, ordem) é preservado. */
export const PRESETS: Record<PresetId, Required<Pick<Scheduling, 'mode'>> & Pick<Scheduling, 'priority' | 'max_plays' | 'cooldown'>> = {
  manual: { mode: 'manual' },
  once: { mode: 'scheduled', max_plays: 1, cooldown: 0, priority: 100 },
  important: { mode: 'scheduled', max_plays: 1, cooldown: 0, priority: 500 },
  repeat: { mode: 'scheduled', max_plays: null, cooldown: 2, priority: 50 },
  filler: { mode: 'scheduled', max_plays: null, cooldown: 0, priority: 10 },
};
export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];

/** Valores padrão do Data Model §8.1, para ler `scheduling` ausente ou parcial. */
export const SCHEDULING_DEFAULTS = { mode: 'scheduled', priority: 100, max_plays: 1, cooldown: 0 } as const;

export function resolveScheduling(s: Scheduling | undefined): { mode: 'scheduled' | 'manual'; priority: number; max_plays: number | null; cooldown: number } {
  return {
    mode: s?.mode ?? SCHEDULING_DEFAULTS.mode,
    priority: s?.priority ?? SCHEDULING_DEFAULTS.priority,
    max_plays: s?.max_plays === undefined ? SCHEDULING_DEFAULTS.max_plays : s.max_plays,
    cooldown: s?.cooldown ?? SCHEDULING_DEFAULTS.cooldown,
  };
}

/** A predefinição que descreve o agendamento atual, ou `null` ("Personalizado"). */
export function detectPreset(s: Scheduling | undefined): PresetId | null {
  const r = resolveScheduling(s);
  if (r.mode === 'manual') return 'manual';
  return PRESET_IDS.find((id) => {
    const p = PRESETS[id];
    return p.mode === 'scheduled' && p.priority === r.priority && p.max_plays === r.max_plays && p.cooldown === r.cooldown;
  }) ?? null;
}

export const PRIORITY_LEVELS = [
  { value: 10, key: 'min' },
  { value: 50, key: 'low' },
  { value: 100, key: 'normal' },
  { value: 500, key: 'high' },
  { value: 900, key: 'very_high' },
] as const;

/** Rótulo da prioridade; valor fora da lista usa o mais próximo e mostra o número ("Normal (120)"). */
export function priorityLevel(priority: number): { key: (typeof PRIORITY_LEVELS)[number]['key']; exact: boolean } {
  let best: (typeof PRIORITY_LEVELS)[number] = PRIORITY_LEVELS[0];
  for (const l of PRIORITY_LEVELS) if (Math.abs(l.value - priority) < Math.abs(best.value - priority)) best = l;
  return { key: best.key, exact: best.value === priority };
}
