import './ui.css';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

export interface SplitPaneProps {
  /** `horizontal`: um painel ao lado do outro; `vertical`: um em cima do outro. */
  direction?: 'horizontal' | 'vertical';
  first: ReactNode;
  second: ReactNode;
  /** Nome do divisor para o leitor de tela (já traduzido). */
  label: string;
  /** Fração do primeiro painel (0 a 1). Padrão 0,5. Um valor novo reposiciona o divisor. */
  initial?: number;
  min?: number;
  max?: number;
  onChange?: (fraction: number) => void;
  /** Esconde o segundo painel e o divisor sem desmontá-los (o estado do que está dentro continua). */
  collapseSecond?: boolean;
  className?: string;
}

/** Painel do divisor. Quando o conteúdo rola, o painel entra na tabulação para o teclado também rolar (WCAG 2.1.1). */
function Pane({ children, hidden }: { children: ReactNode; hidden?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (): void => setScrolls(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="ui-split-pane" hidden={hidden} {...(scrolls ? { tabIndex: 0 } : {})}>
      {children}
    </div>
  );
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Dois painéis com divisor arrastável pelo mouse e movido por teclado (setas, Shift para passo maior,
 * Home e End) (F2.4, #291). O divisor é um `role="separator"` focável com `aria-valuenow` em porcentagem.
 */
export function SplitPane({ direction = 'horizontal', first, second, label, initial = 0.5, min = 0.15, max = 0.85, onChange, collapseSecond = false, className }: SplitPaneProps) {
  const [fraction, setFraction] = useState(clamp(initial, min, max));
  // outro ponto de partida (o painel de baixo trocou): segue ele
  const [from, setFrom] = useState(initial);
  if (from !== initial) {
    setFrom(initial);
    setFraction(clamp(initial, min, max));
  }
  const box = useRef<HTMLDivElement>(null);
  const horizontal = direction === 'horizontal';
  const set = (next: number): void => {
    const v = clamp(next, min, max);
    setFraction(v);
    onChange?.(v);
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const size = horizontal ? rect.width : rect.height;
    if (size <= 0) return;
    set(((horizontal ? e.clientX - rect.left : e.clientY - rect.top) / size));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const back = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const forward = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (e.key === back) set(fraction - step);
    else if (e.key === forward) set(fraction + step);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(max);
    else return;
    e.preventDefault();
  };
  const sizes = { [horizontal ? 'gridTemplateColumns' : 'gridTemplateRows']: collapseSecond ? '1fr 0 0' : `${fraction}fr 6px ${1 - fraction}fr` };
  return (
    <div ref={box} className={['ui-split', `ui-split-${direction}`, className].filter(Boolean).join(' ')} style={sizes}>
      <Pane>{first}</Pane>
      <div
        hidden={collapseSecond}
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-orientation={horizontal ? 'vertical' : 'horizontal'}
        aria-valuemin={Math.round(min * 100)}
        aria-valuemax={Math.round(max * 100)}
        aria-valuenow={Math.round(fraction * 100)}
        className="ui-split-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      />
      <Pane hidden={collapseSecond}>{second}</Pane>
    </div>
  );
}
