import { useState, type ReactNode } from 'react';
import { moveScenes } from '../chapter-manager/commands';
import type { DocumentStore } from '../document';
import { runCommand } from '../scene-editor/commands';
import { linksBrokenByMove } from './links';
import { DeleteDialog, MoveDialog } from './SceneDialogs';

type Request = { kind: 'move'; sceneId: string; chapter: string | null } | { kind: 'delete'; sceneId: string };

export interface SceneActions {
  /** Muda de capítulo; se alguma ligação deixaria de valer, pergunta antes. */
  move: (sceneId: string, chapter: string | null) => void;
  /** Mostra o que será afetado e pede confirmação. */
  remove: (sceneId: string) => void;
  /** Janela da pergunta em aberto; quem usa o hook a desenha em qualquer lugar da tela. */
  dialog: ReactNode;
}

/** Mover e apagar cena com as mesmas perguntas no Editor de cenas e em Capítulos e cenas. */
export function useSceneActions(store: DocumentStore, run: (fn: () => void) => void): SceneActions {
  const [request, setRequest] = useState<Request | null>(null);
  const close = (): void => setRequest(null);
  return {
    move: (sceneId, chapter) => {
      const doc = store.getState().doc;
      if (linksBrokenByMove(doc, new Set([sceneId]), chapter).length > 0) setRequest({ kind: 'move', sceneId, chapter });
      else run(() => runCommand(store, moveScenes, { sceneIds: [sceneId], chapter }));
    },
    remove: (sceneId) => setRequest({ kind: 'delete', sceneId }),
    dialog: !request ? null : request.kind === 'move' ? <MoveDialog store={store} run={run} close={close} {...request} /> : <DeleteDialog store={store} run={run} close={close} sceneId={request.sceneId} />,
  };
}
