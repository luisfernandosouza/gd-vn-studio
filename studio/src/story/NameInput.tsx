import { useRef, useState } from 'react';
import { setChapterField } from '../chapter-manager/commands';
import type { DocumentStore } from '../document';
import { useT } from '../i18n';
import { runCommand, setSceneField } from '../scene-editor/commands';
import type { ChapterEntry, SceneEntry } from './structure';

/** Nome editado na própria lista: Enter ou sair do campo grava, Esc desiste, vazio mantém o que era. */
function NameInput({ label, title, onCommit, onDone }: { label: string; title: string; onCommit: (title: string) => void; onDone: () => void }) {
  const done = useRef(false);
  const finish = (value: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone();
    const next = value?.trim();
    if (next && next !== title) onCommit(next);
  };
  return (
    <input
      autoFocus
      aria-label={label}
      defaultValue={title}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
    />
  );
}

export function SceneNameInput({ store, scene, run, onDone }: { store: DocumentStore; scene: SceneEntry; run: (fn: () => void) => void; onDone: () => void }) {
  const t = useT();
  return <NameInput label={t('studio/scenes/rename_label')} title={scene.title} onDone={onDone} onCommit={(value) => run(() => runCommand(store, setSceneField, { sceneId: scene.id, path: '/title', value }))} />;
}

export function ChapterNameInput({ store, chapter, run, onDone }: { store: DocumentStore; chapter: ChapterEntry; run: (fn: () => void) => void; onDone: () => void }) {
  const t = useT();
  return <NameInput label={t('studio/tree/rename_chapter')} title={chapter.title} onDone={onDone} onCommit={(value) => run(() => runCommand(store, setChapterField, { chapterId: chapter.id, path: '/title', value }))} />;
}

/** Campo de título sempre à vista: grava enquanto se digita, e apagado por inteiro volta ao que era ao sair. */
export function TitleInput({ label, value, onWrite, id }: { label?: string; value: string; onWrite: (title: string) => void; id?: string }) {
  const [empty, setEmpty] = useState(false);
  const before = useRef(value);
  return (
    <input
      id={id}
      aria-label={label}
      value={empty ? '' : value}
      onFocus={() => (before.current = value)}
      onChange={(e) => {
        const blank = e.target.value.trim() === '';
        setEmpty(blank);
        if (!blank) onWrite(e.target.value);
      }}
      onBlur={() => {
        if (!empty) return;
        setEmpty(false);
        if (before.current !== value) onWrite(before.current);
      }}
    />
  );
}
