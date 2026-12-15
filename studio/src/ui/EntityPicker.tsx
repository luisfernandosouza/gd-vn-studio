import './ui.css';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconButton } from './IconButton';

export interface EntityOption {
  id: string;
  /** Nome que o autor vê (nunca o UUID). */
  label: string;
  /** Texto de apoio (ex.: o capítulo da cena). Também entra na busca. */
  hint?: string;
  /** Miniatura ou ícone da opção. */
  thumb?: ReactNode;
}

export interface EntityPickerProps {
  /** Nome do campo (já traduzido); vira o nome acessível da caixa. */
  label: string;
  options: EntityOption[];
  /** `id` escolhido, ou `null`/vazio para nada. */
  value: string | null;
  onChange: (id: string | null) => void;
  /** Texto de "nenhum resultado" (já traduzido). */
  emptyText: string;
  /** Com isto, aparece o botão de limpar com este nome (já traduzido). */
  clearLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Seletor de entidade por nome, com busca (F2.4, #291): padrão combobox/listbox do WAI-ARIA. Digitar filtra
 * (sem acento nem maiúsculas); setas movem, Enter escolhe, Esc fecha sem mudar. Mostra o nome, nunca o id.
 */
export function EntityPicker({ label, options, value, onChange, emptyText, clearLabel, placeholder, disabled }: EntityPickerProps) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.id === value) ?? null;
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const shown = useMemo(() => {
    const q = fold((query ?? '').trim());
    return q === '' ? options : options.filter((o) => fold(`${o.label} ${o.hint ?? ''}`).includes(q));
  }, [options, query]);
  const choose = (o: EntityOption): void => {
    onChange(o.id);
    setQuery(null);
    setOpen(false);
  };
  const close = (): void => {
    setQuery(null);
    setOpen(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(shown.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const o = shown[Math.min(active, shown.length - 1)];
      if (o) choose(o);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      close();
    }
  };
  const activeId = open && shown[active] ? `${listId}-${shown[active]!.id}` : undefined;
  return (
    <span className="ui-picker">
      <span className="ui-picker-box">
        {selected?.thumb && query === null && <span className="ui-picker-thumb">{selected.thumb}</span>}
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          disabled={disabled}
          placeholder={placeholder}
          value={query ?? selected?.label ?? ''}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={close}
          onKeyDown={onKeyDown}
        />
        {clearLabel && selected && !disabled && (
          <IconButton
            label={clearLabel}
            icon="✕"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange(null);
              close();
              input.current?.focus();
            }}
          />
        )}
      </span>
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="ui-picker-list">
          {shown.length === 0 && (
            <li role="presentation" className="ui-picker-empty">
              {emptyText}
            </li>
          )}
          {shown.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${o.id}`}
              role="option"
              aria-selected={o.id === value}
              data-active={i === active || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
              onMouseEnter={() => setActive(i)}
            >
              {o.thumb && <span className="ui-picker-thumb">{o.thumb}</span>}
              <span>{o.label}</span>
              {o.hint && <small>{o.hint}</small>}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
