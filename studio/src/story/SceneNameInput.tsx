import { useRef } from 'react';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { runCommand, setSceneField } from '../scene-editor/commands';
import type { SceneEntry } from './structure';

/** Nome da cena editado na própria lista: Enter ou sair do campo grava, Esc desiste, vazio mantém o que era. */
export function SceneNameInput({ store, scene, run, onDone }: { store: DocumentStore; scene: SceneEntry; run: (fn: () => void) => void; onDone: () => void }) {
  const t = useT();
  const done = useRef(false);
  const finish = (value: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone();
    const title = value?.trim();
    if (title && title !== scene.title) run(() => runCommand(store, setSceneField, { sceneId: scene.id, path: '/title', value: title }));
  };
  return (
    <input
      autoFocus
      aria-label={t('studio/scenes/rename_label')}
      defaultValue={scene.title}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
    />
  );
}
