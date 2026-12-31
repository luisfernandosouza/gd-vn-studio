import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { AssetThumb } from '../media';
import { assetsOf } from '../assets/model';
import { Icon } from './icons';
import { libraryOf, searchLibrary, type LibraryItem } from './library';
import type { Measure } from './measure';
import type { Json } from './model';

export interface LibraryPanelProps {
  doc: LogicalDocument;
  screen: Json;
  measure: Measure;
  /** Clique: o item entra na tela sem escolher o lugar. */
  onAdd: (item: LibraryItem) => void;
  /** Arraste: `true` enquanto o ponteiro está sobre a área de edição. */
  onDrag: (item: LibraryItem, x: number, y: number) => boolean;
  onDrop: (item: LibraryItem, x: number, y: number) => void;
  onCancel: () => void;
}

const DRAG_THRESHOLD = 4;
/** Itens mostrados por categoria; o resto aparece pela busca. */
const LIMIT = 60;

/** Biblioteca do que entra na tela, em categorias, com busca. Clique adiciona; arrastar escolhe o lugar. */
export function LibraryPanel({ doc, screen, measure, onAdd, onDrag, onDrop, onCancel }: LibraryPanelProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [ghost, setGhost] = useState<{ item: LibraryItem; x: number; y: number; over: boolean } | null>(null);
  const start = useRef<{ item: LibraryItem; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const all = useMemo(() => libraryOf(doc, screen, measure, t), [doc, screen, measure, t]);
  const shown = searchLibrary(all, query);
  const assets = assetsOf(doc);

  const move = (e: ReactPointerEvent): void => {
    const from = start.current;
    if (!from || (!ghost && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_THRESHOLD)) return;
    if (!ghost) e.currentTarget.setPointerCapture?.(e.pointerId);
    dragged.current = true;
    setGhost({ item: from.item, x: e.clientX, y: e.clientY, over: onDrag(from.item, e.clientX, e.clientY) });
  };
  const end = (drop: boolean): void => {
    start.current = null;
    if (!ghost) return;
    setGhost(null);
    if (drop && ghost.over) onDrop(ghost.item, ghost.x, ghost.y);
    else onCancel();
  };

  return (
    <section className="me-library" aria-label={t('studio/menu/element_lib')} onKeyDown={(e) => e.key === 'Escape' && end(false)}>
      <input type="search" className="me-search" aria-label={t('studio/menu/lib_search')} placeholder={t('studio/menu/lib_search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {shown.map((c) => (
        <details key={c.id} open={query !== '' || !closed[c.id]} onToggle={(e) => query === '' && e.currentTarget.open === !!closed[c.id] && setClosed({ ...closed, [c.id]: !e.currentTarget.open })}>
          <summary>{c.label}</summary>
          <div className="me-library-items">
            {c.items.slice(0, LIMIT).map((item) => {
              const asset = item.asset ? assets[item.asset] : undefined;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="me-library-item"
                  title={item.asset && !('background' in item.adds && item.adds.background.set) ? item.asset : undefined}
                  onPointerDown={(e) => {
                    dragged.current = false;
                    if (e.button === 0) start.current = { item, x: e.clientX, y: e.clientY };
                  }}
                  onPointerMove={move}
                  onPointerUp={() => end(true)}
                  onPointerCancel={() => end(false)}
                  onClick={() => (dragged.current ? (dragged.current = false) : onAdd(item))}
                >
                  <span className="me-library-pic" aria-hidden="true">{asset ? <AssetThumb path={asset.path} type={asset.type} alt="" size={36} /> : <Icon name={item.icon ?? 'image'} />}</span>
                  <span className="me-library-name">{item.label}</span>
                </button>
              );
            })}
          </div>
          {c.items.length === 0 && <p className="ps-desc">{t('studio/menu/lib_empty')}</p>}
          {c.items.length > LIMIT && <p className="ps-desc">{t('studio/menu/lib_more', { count: c.items.length - LIMIT })}</p>}
        </details>
      ))}
      {!shown.length && <p className="ps-desc">{t('studio/menu/lib_none')}</p>}
      <small className="ps-desc">{t('studio/menu/element_enters')}</small>
      {ghost && (
        <span className={`me-ghost${ghost.over ? '' : ' me-ghost-out'}`} style={{ left: ghost.x, top: ghost.y }}>
          {ghost.item.label}
        </span>
      )}
    </section>
  );
}
