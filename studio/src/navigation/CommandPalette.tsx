import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '../i18n';
import { filterCommands, type PaletteCommand } from './palette-filter';
import './palette.css';

/**
 * Paleta de comandos (F5.9, #323): Ctrl+K (⌘K) abre uma busca pelas ações do app; ↑/↓ escolhem, Enter executa, Esc fecha e devolve o foco.
 * Segue o padrão WAI-ARIA de combobox com lista (a caixa é um `input`, que admite o papel).
 */
export function CommandPalette({ getCommands }: { getCommands: () => readonly PaletteCommand[] }) {
  const t = useT();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const back = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((was) => {
          if (!was) back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          return !was;
        });
        setQuery('');
        setActive(0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  if (!open) return null;
  // a lista (inclusive as cenas do projeto) é montada ao abrir e a cada tecla, nunca enquanto a paleta está fechada
  const results = filterCommands(getCommands(), query);
  const current = Math.min(active, Math.max(results.length - 1, 0));
  const close = (): void => {
    setOpen(false);
    requestAnimationFrame(() => back.current?.focus());
  };
  const run = (c: PaletteCommand | undefined): void => {
    if (!c) return;
    close();
    c.run();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) setActive((current + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(results[current]);
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };
  const optionId = (i: number): string => `${uid}-opt-${i}`;
  return (
    <div className="palette-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label={t('studio/palette/title')} className="palette" onKeyDown={onKeyDown}>
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={`${uid}-list`}
          aria-autocomplete="list"
          aria-activedescendant={results.length > 0 ? optionId(current) : undefined}
          aria-label={t('studio/palette/input')}
          placeholder={t('studio/palette/input')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
        />
        <ul id={`${uid}-list`} role="listbox" aria-label={t('studio/palette/title')}>
          {results.map((c, i) => (
            <li key={c.id} id={optionId(i)} role="option" aria-selected={i === current} className={i === current ? 'palette-active' : undefined} onMouseDown={(e) => { e.preventDefault(); run(c); }} onMouseMove={() => setActive(i)}>
              <span>{c.label}</span>
              <small>{c.group}</small>
            </li>
          ))}
        </ul>
        {results.length === 0 && <p role="status">{t('studio/palette/none')}</p>}
      </div>
    </div>
  );
}
