import './ui.css';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface DialogProps {
  title: string;
  children: ReactNode;
  /** Botões, na ordem em que aparecem. O primeiro habilitado recebe o foco. */
  actions: ReactNode;
  /** Esc e clique fora; ausente = o autor precisa escolher uma das ações. */
  onClose?: () => void;
}

/** Janela modal (fora da árvore de quem a abriu, para não herdar o estilo dela) com foco preso dentro; ao fechar, o foco volta para onde estava. */
export function Dialog({ title, children, actions, onClose }: DialogProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (box.current?.querySelector<HTMLElement>('.ui-dialog-actions button:not(:disabled)') ?? box.current)?.focus();
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Ctrl+Z e os atalhos dos editores não agem por trás da janela
    e.stopPropagation();
    e.nativeEvent.stopPropagation();
    if (e.key === 'Escape' && onClose) {
      e.preventDefault();
      onClose();
    }
    if (e.key !== 'Tab') return;
    const items = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, a[href]') ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey ? document.activeElement === first || document.activeElement === box.current : document.activeElement === last) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  };
  return createPortal(
    <div className="ui-dialog-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className="ui-dialog" onKeyDown={onKeyDown}>
        <h2 id={id}>{title}</h2>
        <div className="ui-dialog-body">{children}</div>
        <div className="ui-dialog-actions">{actions}</div>
      </div>
    </div>,
    document.body,
  );
}
