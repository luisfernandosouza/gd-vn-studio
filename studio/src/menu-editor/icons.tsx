import type { ReactNode } from 'react';

/** Desenhos de 16×16 do Editor de telas, na cor do texto em volta. */
const PATHS: Record<string, ReactNode> = {
  button: <><rect x="1.5" y="4.5" width="13" height="7" rx="2" /><path d="M5 8h6" /></>,
  image: <><rect x="2" y="3" width="12" height="10" rx="1" /><path d="m2.5 11.5 3.5-4 3 3 2-1.5 2.5 2.5" /><circle cx="10.5" cy="6" r="1" /></>,
  label: <path d="M3 4.5V3h10v1.5M8 3v10M6 13h4" />,
  hotspot: <><rect x="2" y="2" width="12" height="12" rx="1" strokeDasharray="2.5 2" /><path d="m7 7 5 2-2.2.8L9 12z" /></>,
  slider: <><path d="M2 8h12" /><circle cx="6" cy="8" r="2" /></>,
  toggle: <><rect x="1.5" y="4.5" width="13" height="7" rx="3.5" /><circle cx="11" cy="8" r="1.8" /></>,
  select: <><rect x="1.5" y="4" width="13" height="8" rx="1.5" /><path d="m9.5 7 1.5 2 1.5-2" /></>,
  slot_grid: <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" />,
  container: <path d="M2.5 2.5h11v3h-11zM2.5 6.5h11v3h-11zM2.5 10.5h11v3h-11z" />,
  backlog_list: <path d="M2 4h1M5 4h9M2 8h1M5 8h9M2 12h1M5 12h9" />,
  group: <><path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" /><rect x="5" y="5" width="6" height="6" /></>,
  open: <path d="m4 6 4 4 4-4" />,
  closed: <path d="m6 4 4 4-4 4" />,
  eye: <><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></>,
  eye_off: <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM2.5 13.5l11-11" />,
  lock: <><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 0 1 6 0v2" /></>,
  unlock: <><rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5 7V5a3 3 0 0 1 5.8-1" /></>,
  forward: <path d="M8 13V3M4 7l4-4 4 4" />,
  backward: <path d="M8 3v10M4 9l4 4 4-4" />,
};
const ALIAS: Record<string, string> = { layer: 'image', gallery_grid: 'slot_grid', records_list: 'backlog_list', licenses_list: 'backlog_list' };

export function Icon({ name }: { name: string }) {
  return (
    <svg className="me-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {PATHS[ALIAS[name] ?? name] ?? PATHS.image}
    </svg>
  );
}
