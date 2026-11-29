/** Encaixe do canvas (UI Spec §9): na grade e nas bordas e centros dos outros elementos. */
export const GRID_STEP = 0.025;
export const SNAP_DISTANCE = 0.008;

/** Valor encaixado: no alvo mais próximo dentro da distância, senão na grade. */
export function snapValue(value: number, targets: readonly number[], grid: boolean): number {
  let best = value;
  let bestDist = SNAP_DISTANCE;
  for (const t of targets) {
    const d = Math.abs(t - value);
    if (d <= bestDist) {
      best = t;
      bestDist = d;
    }
  }
  if (best !== value) return best;
  return grid ? Math.round(value / GRID_STEP) * GRID_STEP : value;
}
