import './ui.css';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title' | 'children'> {
  /** Nome acessível e dica: um botão só com ícone sempre tem nome. */
  label: string;
  /** O ícone (texto, SVG…); é decorativo, o nome vem de `label`. */
  icon: ReactNode;
  /** Botão de alternância (`aria-pressed`). */
  pressed?: boolean;
}

/** Botão só com ícone, com nome acessível obrigatório e dica (F2.4, #291). */
export function IconButton({ label, icon, pressed, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button {...rest} type={type} className={['ui-icon-button', className].filter(Boolean).join(' ')} aria-label={label} title={label} aria-pressed={pressed}>
      <span aria-hidden="true">{icon}</span>
    </button>
  );
}
