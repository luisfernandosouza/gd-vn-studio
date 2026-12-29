import './ui.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface MenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Ação destrutiva: aparece em destaque. */
  danger?: boolean;
  /** Atalho mostrado à direita (só texto; quem atende o atalho é o app). */
  shortcut?: string;
  /** Linha divisória antes do item. */
  separatorBefore?: boolean;
}

interface MenuListProps {
  items: MenuItem[];
  label: string;
  onClose: (restoreFocus: boolean) => void;
  style?: React.CSSProperties;
}

/** Lista de itens com foco itinerante (setas, Home, End, Enter, Espaço, Esc e Tab), usada por `Menu` e `ContextMenu`. */
function MenuList({ items, label, onClose, style }: MenuListProps) {
  const ref = useRef<HTMLUListElement>(null);
  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
  const [active, setActive] = useState(enabled[0] ?? -1);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.focus();
  }, [active]);
  const move = (dir: 1 | -1): void => {
    if (enabled.length === 0) return;
    const at = enabled.indexOf(active);
    setActive(enabled[(at + dir + enabled.length) % enabled.length]!);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>): void => {
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Home') setActive(enabled[0] ?? -1);
    else if (e.key === 'End') setActive(enabled[enabled.length - 1] ?? -1);
    else if (e.key === 'Escape') onClose(true);
    else if (e.key === 'Tab') onClose(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };
  const choose = (item: MenuItem): void => {
    if (item.disabled) return;
    onClose(true);
    item.onSelect();
  };
  return (
    <ul ref={ref} role="menu" aria-label={label} className="ui-menu-list" style={style} onKeyDown={onKeyDown}>
      {items.map((item, i) => (
        <li key={item.id} role="none" className={item.separatorBefore ? 'ui-menu-sep' : undefined}>
          <button
            type="button"
            role="menuitem"
            data-index={i}
            tabIndex={i === active ? 0 : -1}
            disabled={item.disabled}
            className={item.danger ? 'ui-menu-danger' : undefined}
            onClick={() => choose(item)}
            onMouseEnter={() => !item.disabled && setActive(i)}
          >
            <span>{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface MenuProps {
  /** Texto do botão que abre o menu (e nome do menu). */
  label: string;
  /** Nome acessível do botão, quando o texto é só um símbolo ("⋯"). */
  ariaLabel?: string;
  items: MenuItem[];
  className?: string;
  /** Lado do botão em que o menu se alinha: `end` para botões junto à borda direita da janela (não passa da janela). */
  align?: 'start' | 'end';
}

/** Botão que abre um menu de ações, com teclado e foco de volta ao botão ao fechar (F2.4, #291). */
export function Menu({ label, ariaLabel, items, className, align = 'start' }: MenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  const close = (restoreFocus: boolean): void => {
    setOpen(false);
    if (restoreFocus) button.current?.focus();
  };
  return (
    <div ref={root} className={['ui-menu', className].filter(Boolean).join(' ')}>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label}
      </button>
      {open && (
        <div id={id} className={align === 'end' ? 'ui-menu-popup ui-menu-popup-end' : 'ui-menu-popup'}>
          <MenuList items={items} label={ariaLabel ?? label} onClose={close} />
        </div>
      )}
    </div>
  );
}

export interface ContextMenuProps {
  /** Nome do menu para o leitor de tela. */
  label: string;
  items: MenuItem[];
  children: ReactNode;
  className?: string;
  /** Sem menu próprio por enquanto: vale o do sistema. */
  disabled?: boolean;
}

/**
 * Menu de contexto (F2.4, #291): botão direito, tecla Menu ou Shift+F10 sobre a área. O mouse abre no ponteiro;
 * o teclado abre no canto da área. Fecha com Esc (o foco volta a quem o tinha na área) ou clicando fora.
 */
export function ContextMenu({ label, items, children, className, disabled }: ContextMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** Quem tinha o foco dentro da área ao abrir: o foco volta para ele. */
  const origin = useRef<HTMLElement | null>(null);
  const openAt = (p: { x: number; y: number }): void => {
    const active = document.activeElement;
    origin.current = active instanceof HTMLElement && area.current?.contains(active) && !popup.current?.contains(active) ? active : null;
    setAt(p);
  };
  // perto da borda da janela, o menu recua para caber inteiro
  useLayoutEffect(() => {
    const box = popup.current?.getBoundingClientRect();
    if (!at || !box) return;
    const x = Math.max(0, Math.min(at.x, window.innerWidth - box.width - 4));
    const y = Math.max(0, Math.min(at.y, window.innerHeight - box.height - 4));
    if (x !== at.x || y !== at.y) setAt({ x, y });
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const onDown = (e: MouseEvent): void => {
      if (!(e.target as Element).closest?.('.ui-context-popup')) setAt(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [at]);
  return (
    <div
      ref={area}
      tabIndex={-1}
      className={['ui-context', className].filter(Boolean).join(' ')}
      onContextMenu={(e) => {
        if (disabled) return;
        e.preventDefault();
        openAt({ x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const r = area.current?.getBoundingClientRect();
          openAt({ x: r?.left ?? 0, y: r?.top ?? 0 });
        }
      }}
    >
      {children}
      {at && (
        <div ref={popup} className="ui-context-popup" style={{ position: 'fixed', left: at.x, top: at.y }}>
          <MenuList
            items={items}
            label={label}
            onClose={(restore) => {
              setAt(null);
              if (restore) (origin.current?.isConnected ? origin.current : area.current)?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}
