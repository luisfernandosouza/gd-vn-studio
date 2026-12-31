import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '../i18n';
import { openBrace, splitInterpolation } from './interpolation';

interface InterpVar {
  id: string;
  label: string;
}

/**
 * Campo de texto com `{variável}` (F5.8, #322): digitar `{` abre a lista de variáveis e a escolha insere `{id}`; abaixo, uma
 * prévia mostra cada `{variável}` como pastilha com o nome legível (e em alerta quando a variável não existe, R019).
 */
export function InterpolatedTextarea({ label, value, variables, onChange, rows = 3 }: { /** Altura mínima, em linhas; o campo cresce com o texto. */ rows?: number; label: string; value: string; variables: InterpVar[]; onChange: (v: string, typing?: boolean) => void }) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const uid = useId();
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const found = openBrace(value, caret);
  const open = found && found.start !== dismissed ? found : null;
  const q = open?.query.toLowerCase() ?? '';
  const options = open ? variables.filter((v) => v.id.toLowerCase().includes(q) || v.label.toLowerCase().includes(q)).slice(0, 8) : [];
  const shown = open !== null && options.length > 0;
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (i: number): string => `${uid}-opt-${i}`;
  const pieces = splitInterpolation(value);
  const hasVar = pieces.some((p) => 'variable' in p);

  const insert = (id: string): void => {
    if (!open) return;
    const next = `${value.slice(0, open.start)}{${id}}${value.slice(caret)}`;
    const pos = open.start + id.length + 2;
    onChange(next, true);
    setCaret(pos);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  };

  /** Com a lista aberta, ↑/↓ navegam, Enter/Tab inserem e Esc fecha; nenhuma dessas teclas sobe para o Roteiro (que criaria outra fala). */
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!shown || e.ctrlKey || e.metaKey || e.altKey) return;
    const pick = options[current];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setActive((current + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && pick) {
      e.preventDefault();
      e.stopPropagation();
      insert(pick.id);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(open?.start ?? null);
    }
  };

  return (
    <>
      <span className="se-grow" data-text={value}>
      <textarea
        ref={ref}
        aria-label={label}
        aria-controls={shown ? `${uid}-list` : undefined}
        aria-activedescendant={shown ? optionId(current) : undefined}
        onKeyDown={onKeyDown}
        rows={rows}
        value={value}
        onChange={(e) => {
          setCaret(e.target.selectionStart);
          setActive(0);
          setDismissed(null);
          onChange(e.target.value, true);
        }}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
        onClick={(e) => setCaret(e.currentTarget.selectionStart)}
        onBlur={() => setCaret(0)}
      />
      </span>
      {shown && (
        <ul id={`${uid}-list`} role="listbox" aria-label={t('studio/scene/interp/pick')} className="interp-list">
          {options.map((v, i) => (
            <li key={v.id} id={optionId(i)} role="option" aria-selected={i === current} className={i === current ? 'interp-active' : undefined} onMouseDown={(e) => { e.preventDefault(); insert(v.id); }}>
              {v.label} <code>{v.id}</code>
            </li>
          ))}
        </ul>
      )}
      {hasVar && (
        <p className="interp-preview" aria-label={t('studio/scene/interp/preview')}>
          {pieces.map((p, i) => {
            if ('text' in p) return <span key={i}>{p.text}</span>;
            const known = variables.find((v) => v.id === p.variable);
            return (
              <span key={i} className={known ? 'interp-chip' : 'interp-chip interp-chip-missing'} title={known ? p.variable : t('studio/scene/interp/missing', { name: p.variable })}>
                {known ? known.label : p.variable}
              </span>
            );
          })}
        </p>
      )}
    </>
  );
}
