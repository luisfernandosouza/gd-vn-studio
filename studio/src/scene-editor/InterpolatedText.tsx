import { useRef, useState } from 'react';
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
export function InterpolatedTextarea({ label, value, variables, onChange }: { label: string; value: string; variables: InterpVar[]; onChange: (v: string, typing?: boolean) => void }) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const open = openBrace(value, caret);
  const q = open?.query.toLowerCase() ?? '';
  const options = open ? variables.filter((v) => v.id.toLowerCase().includes(q) || v.label.toLowerCase().includes(q)).slice(0, 8) : [];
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

  return (
    <>
      <textarea
        ref={ref}
        aria-label={label}
        rows={3}
        value={value}
        onChange={(e) => {
          setCaret(e.target.selectionStart);
          onChange(e.target.value, true);
        }}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
        onClick={(e) => setCaret(e.currentTarget.selectionStart)}
        onBlur={() => setCaret(0)}
      />
      {open && options.length > 0 && (
        <ul role="listbox" aria-label={t('studio/scene/interp/pick')} className="interp-list">
          {options.map((v) => (
            <li key={v.id} role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); insert(v.id); }}>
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
