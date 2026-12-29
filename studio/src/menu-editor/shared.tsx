import { useId, useState } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { AssetThumb } from '../media';
import { assetsOf } from '../assets/model';
import { EntityPicker } from '../ui';

/** Campo de texto que só grava ao sair do campo ou com Enter (um passo de undo por edição). */
export function Draft({ label, value, hint, error, placeholder, list, multiline, onInput, onCommit }: { label: string; value: string; hint?: string; error?: string | null; placeholder?: string; list?: string; /** Texto de várias linhas: Enter quebra a linha e Ctrl+Enter grava. */ multiline?: boolean; /** Cada letra digitada, para validar sem esperar a saída do campo. */ onInput?: (v: string) => void; onCommit: (v: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea
          id={id}
          rows={2}
          value={draft ?? value}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit();
          }}
        />
      ) : (
        <input
          id={id}
          type="text"
          value={draft ?? value}
          placeholder={placeholder}
          list={list}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            onInput?.(e.target.value);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
          }}
        />
      )}
      {error && <small role="alert">{error}</small>}
      {hint && <small>{hint}</small>}
    </div>
  );
}

/** Número com rascunho: grava ao sair do campo; em branco apaga o campo. */
export function DraftNumber({ label, value, step, min, max, placeholder, onCommit }: { label: string; value: number | undefined; step?: number; min?: number; max?: number; placeholder?: string; onCommit: (v: number | undefined) => void }) {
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
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </div>
  );
}

const ASSET_KINDS = { image: ['image', 'background', 'sprite'], music: ['audio_music'] } as const;

/** Asset do projeto escolhido por busca, com miniatura. Um id que não está mais no projeto continua à vista. */
export function AssetField({ doc, label, value, kind, onChange }: { doc: LogicalDocument; label: string; value: string; kind: keyof typeof ASSET_KINDS; onChange: (id: string | undefined) => void }) {
  const t = useT();
  const types: readonly string[] = ASSET_KINDS[kind];
  const options = Object.entries(assetsOf(doc))
    .filter(([id, a]) => types.includes(a.type) || id === value)
    .map(([id, a]) => ({ id, label: id, thumb: <AssetThumb path={a.path} type={a.type} alt="" size={24} /> }));
  if (value && !options.some((o) => o.id === value)) options.unshift({ id: value, label: value, thumb: <span aria-hidden="true">?</span> });
  return (
    <div className="ps-field">
      <span className="me-field-name">{label}</span>
      <EntityPicker label={label} options={options} value={value || null} onChange={(id) => onChange(id ?? undefined)} emptyText={t('studio/assets/no_match')} clearLabel={t('studio/menu/clear_field', { label })} />
    </div>
  );
}
