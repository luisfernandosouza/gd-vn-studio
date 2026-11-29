import { useCallback, useEffect, useState } from 'react';
import type { SchedulerEvaluation } from '@vnstudio/plugin-schema';

/** O que o painel precisa da sessão do Preview: notificações e `preview.explain_selection` (PP §3, §4). */
export interface SchedulerSource {
  client: { onNotification(handler: (n: { method: string; params: Record<string, unknown> }) => void): () => void };
  explainSelection(scene?: string): Promise<SchedulerEvaluation>;
}

export interface SchedulerFeed {
  /** Pontos de seleção em ordem de chegada (o mais recente por último). */
  evaluations: SchedulerEvaluation[];
  /** Resposta do último "Verificar agora" (`preview.explain_selection`), sem alterar o jogo. */
  current: SchedulerEvaluation | null;
  error: string | null;
  refresh: (scene?: string) => Promise<void>;
  clear: () => void;
}

export const MAX_EVALUATIONS = 100;

/** `seq` e `phase` são do envelope da notificação, não da avaliação. */
export function toEvaluation(params: Record<string, unknown>): SchedulerEvaluation | null {
  const rest = { ...params };
  delete rest.seq;
  delete rest.phase;
  if (typeof rest.selection_count !== 'number' || typeof rest.chapter !== 'string' || !Array.isArray(rest.candidates)) return null;
  return rest as unknown as SchedulerEvaluation;
}

interface FeedState {
  /** A sessão a que o estado pertence: outra sessão recomeça vazia. */
  source: SchedulerSource | null;
  evaluations: SchedulerEvaluation[];
  current: SchedulerEvaluation | null;
  error: string | null;
}

/** Junta os `scheduler.evaluated` da sessão (guarda os últimos 100) e oferece a consulta imediata. */
export function useSchedulerFeed(source: SchedulerSource | null): SchedulerFeed {
  const [state, setState] = useState<FeedState>({ source, evaluations: [], current: null, error: null });
  const own = state.source === source ? state : { source, evaluations: [], current: null, error: null };
  const update = useCallback(
    (fn: (s: FeedState) => Partial<FeedState>) => setState((prev) => {
      const base = prev.source === source ? prev : { source, evaluations: [], current: null, error: null };
      return { ...base, ...fn(base) };
    }),
    [source],
  );

  useEffect(() => {
    if (!source) return;
    return source.client.onNotification((n) => {
      if (n.method !== 'scheduler.evaluated') return;
      const ev = toEvaluation(n.params);
      if (ev) update((s) => ({ evaluations: [...s.evaluations, ev].slice(-MAX_EVALUATIONS) }));
    });
  }, [source, update]);

  const refresh = useCallback(
    async (scene?: string) => {
      if (!source) return;
      update(() => ({ error: null }));
      try {
        const current = await source.explainSelection(scene);
        update(() => ({ current }));
      } catch (e) {
        update(() => ({ error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [source, update],
  );
  const clear = useCallback(() => update(() => ({ evaluations: [], current: null })), [update]);
  return { evaluations: own.evaluations, current: own.current, error: own.error, refresh, clear };
}
