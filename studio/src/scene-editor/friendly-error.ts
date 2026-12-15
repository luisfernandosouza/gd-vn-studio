import { VNError } from '../document';

/** Erro do editor para a tela (F3.7): texto em linguagem simples com o que fazer; o técnico fica à parte. */
export interface FriendlyError {
  /** Chave i18n da mensagem. */
  key: string;
  /** Texto original (caminhos, ids), só para "Detalhes técnicos". */
  detail: string;
}

export function friendlyError(e: unknown): FriendlyError {
  const detail = e instanceof Error ? e.message : String(e);
  if (e instanceof VNError) {
    if (e.code === 'NOT_FOUND') return { key: 'studio/scene/err/not_found', detail };
    if (e.code === 'CONFLICT') return { key: 'studio/scene/err/conflict', detail };
    if (e.code === 'VALIDATION_FAILED') {
      if (/Outras cenas terminam/.test(detail)) return { key: 'studio/scene/err/scene_in_use', detail };
      if (/ao menos um nó/.test(detail)) return { key: 'studio/scene/err/last_step', detail };
      if (/não tem saída/.test(detail)) return { key: 'studio/scene/err/no_exit', detail };
      if (/precisa de um destino/.test(detail)) return { key: 'studio/scene/err/needs_target', detail };
      return { key: 'studio/scene/err/invalid', detail };
    }
  }
  return { key: 'studio/scene/err/generic', detail };
}
