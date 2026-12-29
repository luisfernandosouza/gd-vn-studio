import { useState } from 'react';
import type { useT } from '../i18n';
import { SETTINGS } from './actions';

/** Seções abertas das propriedades: o que o autor abriu continua aberto ao trocar de item. */
export interface Sections {
  open: Readonly<Record<string, boolean>>;
  toggle: (id: string, on: boolean) => void;
}
export function useSections(): Sections {
  const [open, setOpen] = useState<Record<string, boolean>>({ content: true, place: true, look: true, actions: true, screen: true });
  return { open, toggle: (id, on) => setOpen((o) => ({ ...o, [id]: on })) };
}

export const settingName = (t: ReturnType<typeof useT>, id: string): string => ((SETTINGS as readonly string[]).includes(id) ? t(`studio/menu/set_${id.replace('.', '_')}`) : id);
