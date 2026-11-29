import { useId, useState } from 'react';
/** Campo de texto que só grava ao sair do campo ou com Enter (um passo de undo por edição). */
export function Draft({ label, value, hint, error, placeholder, list, onCommit }: { label: string; value: string; hint?: string; error?: string | null; placeholder?: string; list?: string; onCommit: (v: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={draft ?? value}
        placeholder={placeholder}
        list={list}
        aria-invalid={error ? true : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {error && <small role="alert">{error}</small>}
      {hint && <small>{hint}</small>}
    </div>
  );
}

/** Número com rascunho: grava ao sair do campo; em branco apaga o campo. */
export function DraftNumber({ label, value, step, min, max, onCommit }: { label: string; value: number | undefined; step?: number; min?: number; max?: number; onCommit: (v: number | undefined) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = draft.trim() === '' ? undefined : Number(draft);
    setDraft(null);
    if (n !== undefined && Number.isNaN(n)) return;
    if (n !== value) onCommit(n);
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        value={draft ?? (value === undefined ? '' : String(value))}
        step={step}
        min={min}
        max={max}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </div>
  );
}
