import { useSyncExternalStore } from 'react';
import type { Command, DocumentStore, LogicalDocument } from '../document';

export function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

/** Executa um comando como um passo de undo; devolve `false` e mostra o erro se o modelo recusar. */
export type Run = <A>(command: Command<A>, args: A, coalesceKey?: string) => boolean;

