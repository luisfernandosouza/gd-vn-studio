import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '../i18n';
import type { NodeType } from './nodes';

/** Grupos do menu de passos (F3.8): o autor procura por intenção, não por uma lista plana de 14 tipos. */
const STEP_GROUPS: readonly { id: string; types: readonly NodeType[] }[] = [
  { id: 'dialogue', types: ['line', 'choice'] },
  { id: 'flow', types: ['branch', 'jump', 'interact', 'wait', 'end'] },
  { id: 'scene', types: ['background', 'show', 'hide', 'audio'] },
  { id: 'logic', types: ['effects', 'emit', 'plugin'] },
];

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * "+" que abre um menu de tipos de passo agrupado, com busca (F3.8, #300). Digitar filtra pelo nome do
 * tipo no idioma da interface; ↑/↓ percorrem, Enter escolhe, Esc fecha e devolve o foco ao "+".
 */
export function StepPicker({ label, compact, onPick }: { label: string; compact?: boolean; onPick: (type: NodeType) => void }) {
  const t = useT();
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const groups = useMemo(() => {
    const q = fold(query.trim());
    return STEP_GROUPS.map((g) => ({
      ...g,
      shown: g.types.filter((type) => !q || fold(t(`studio/scene/node/${type}`)).includes(q) || type.includes(q)),
    })).filter((g) => g.shown.length > 0);
  }, [query, t]);
  const flat = groups.flatMap((g) => g.shown);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const close = (restoreFocus: boolean): void => {
    setOpen(false);
    setQuery('');
    setActive(0);
    if (restoreFocus) button.current?.focus();
  };
  const pick = (type: NodeType): void => {
    close(true);
    onPick(type);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (flat.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const type = flat[Math.min(active, flat.length - 1)];
      if (type) pick(type);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') close(false);
  };

  return (
    <div className={`se-picker${compact ? ' se-picker-compact' : ''}`} ref={root}>
      <button ref={button} type="button" className="se-add" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => (open ? close(false) : setOpen(true))}>
        {compact ? '＋' : `＋ ${label}`}
      </button>
      {open && (
        <div className="se-picker-pop">
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls={`${uid}-list`}
            aria-activedescendant={flat.length ? `${uid}-${flat[Math.min(active, flat.length - 1)]}` : undefined}
            aria-label={t('studio/scene/picker/search')}
            placeholder={t('studio/scene/picker/search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
          />
          <ul id={`${uid}-list`} role="listbox" aria-label={label}>
            {groups.map((g) => (
              <li key={g.id} role="presentation">
                <span className="se-picker-group" id={`${uid}-g-${g.id}`}>
                  {t(`studio/scene/group/${g.id}`)}
                </span>
                <ul role="group" aria-labelledby={`${uid}-g-${g.id}`}>
                  {g.shown.map((type) => (
                    <li key={type} id={`${uid}-${type}`} role="option" aria-selected={flat[Math.min(active, flat.length - 1)] === type} onMouseEnter={() => setActive(flat.indexOf(type))} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(type)}>
                      {t(`studio/scene/node/${type}`)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {groups.length === 0 && <li role="presentation" className="se-picker-empty">{t('studio/scene/picker/none')}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
