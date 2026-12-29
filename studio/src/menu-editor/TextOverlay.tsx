import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import type { Json } from './model';
import { textFieldOf } from './text-field';
import type { FontRef } from './theme-style';

export interface TextOverlayProps {
  element: Json;
  /** Lugar do item na área de edição, em pixels da janela. */
  box: { left: number; top: number; width: number; height: number };
  font: FontRef | undefined;
  family: (asset: string) => string;
  zoom: number;
  /** Texto novo, ou `null` se o autor desistiu. */
  onDone: (value: string | null) => void;
}

/** Texto do item escrito no próprio lugar dele. Enter grava, Shift+Enter quebra a linha e Esc desiste. */
export function TextOverlay({ element, box, font, family, zoom, onDone }: TextOverlayProps) {
  const t = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const field = textFieldOf(element) ?? 'text';
  const [value, setValue] = useState(String(element[field] ?? ''));
  const done = useRef(false);
  const finish = (v: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const size = Math.max(13, (font?.size ?? 28) * zoom);
  const lines = value.split('\n').length;
  return (
    <textarea
      ref={ref}
      className="me-writing"
      aria-label={t('studio/menu/text_of', { id: String(element.id) })}
      rows={lines}
      value={value}
      style={{ left: box.left, top: box.top, width: Math.max(140, box.width), minHeight: Math.max(size * 1.5, box.height), fontSize: size, fontFamily: font ? family(font.asset) : undefined, textAlign: element.type === 'button' ? 'center' : 'left' }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') finish(null);
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(value);
        }
      }}
    />
  );
}
