import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useT } from '../i18n';
import { IconButton } from '../ui';
import { Icon } from './icons';
import { BACK_PLACE, layerDrop, layerRows, sharedGroup, type LayerPlace, type LayerRow } from './layers';
import type { Json } from './model';
import { elementName } from './names';
import type { ScreenActions } from './screen-actions';

export interface LayersPanelProps {
  screen: Json;
  selected: readonly string[];
  onSelect: (ids: string[]) => void;
  /** Sem ações, o painel só mostra: a tela ainda é a do jogo ou a prévia ao vivo está ligada. */
  actions: ScreenActions | null;
  /** O que fica no fundo da tela, depois dos itens. */
  children?: ReactNode;
}

const rowNodes = (tree: HTMLElement | null): HTMLElement[] => [...(tree?.querySelectorAll<HTMLElement>('[data-layer]') ?? [])];
const rowNode = (tree: HTMLElement | null, key: string): HTMLElement | undefined => rowNodes(tree).find((n) => n.dataset.layer === key);

/** Distância, em pixels, para um clique virar arraste. */
const DRAG_THRESHOLD = 4;

interface Drag {
  y: number;
  row: LayerRow;
  moved: boolean;
  drop: { key: string; side: 'before' | 'inside' | 'after' | 'end'; place: LayerPlace } | null;
}

/** Camadas da tela, com o item da frente no topo (UI Spec §9): ordem, nome, olho, cadeado e grupos. */
export function LayersPanel({ screen, selected, onSelect, actions, children }: LayersPanelProps) {
  const t = useT();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const tree = useRef<HTMLUListElement>(null);
  const range = useRef<string | null>(null);
  const rows = useMemo(() => layerRows(screen, closed), [screen, closed]);
  const chosen = new Set(selected);
  const isOn = (r: LayerRow): boolean => r.ids.every((id) => chosen.has(id));
  const current = rows.find((r) => r.key === active) ?? rows.find(isOn) ?? rows[0];

  // o item escolhido na tela aparece na lista
  const first = selected[0];
  useEffect(() => {
    if (first) rowNode(tree.current, `item:${first}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [first]);

  const toggleOpen = (r: LayerRow): void => {
    const next = new Set(closed);
    if (!next.delete(r.key)) next.add(r.key);
    setClosed(next);
  };
  const focusRow = (r: LayerRow | undefined): void => {
    if (!r) return;
    setActive(r.key);
    rowNode(tree.current, r.key)?.focus();
  };
  const pick = (r: LayerRow, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    setActive(r.key);
    if (e.shiftKey && range.current) {
      const from = rows.findIndex((x) => x.key === range.current);
      const to = rows.indexOf(r);
      if (from >= 0) return onSelect([...new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).flatMap((x) => x.ids))]);
    }
    range.current = r.key;
    if (e.ctrlKey || e.metaKey) onSelect(isOn(r) ? selected.filter((id) => !r.ids.includes(id)) : [...new Set([...selected, ...r.ids])]);
    else onSelect(r.ids);
  };
  /** O que um arraste ou atalho que começa nesta linha leva. */
  const carried = (r: LayerRow): string[] => (isOn(r) ? [...selected] : r.ids);
  const place = (ids: readonly string[], to: LayerPlace): void => {
    // um grupo livre levado inteiro continua sendo ele mesmo
    const group = sharedGroup(screen, ids);
    const whole = group !== null && rows.some((r) => r.kind === 'group' && r.id === group && r.ids.length === ids.length);
    actions?.place(ids, to, whole);
  };

  // ------------------------------------------------------------------ arraste

  const down = (r: LayerRow, e: ReactPointerEvent): void => {
    if (e.button !== 0 || (e.target as Element).closest('button, input')) return;
    setDrag({ y: e.clientY, row: r, moved: false, drop: null });
  };
  const move = (e: ReactPointerEvent): void => {
    if (!drag || !actions || (!drag.moved && Math.abs(e.clientY - drag.y) < DRAG_THRESHOLD)) return;
    if (!drag.moved) e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ ...drag, moved: true, drop: dropAt(e.clientY, carried(drag.row)) });
  };
  const dropAt = (y: number, ids: string[]): Drag['drop'] => {
    for (const [i, el] of rowNodes(tree.current).entries()) {
      const box = el.getBoundingClientRect();
      if (y >= box.bottom) continue;
      const row = rows[i]!;
      const at = (y - box.top) / Math.max(1, box.height);
      const holds = row.element?.type === 'container';
      const side = holds ? (at < 0.3 ? 'before' : at > 0.7 ? 'after' : 'inside') : at < 0.5 ? 'before' : 'after';
      const to = layerDrop(screen, rows, i, side, ids);
      return to && { key: row.key, side: row.kind === 'group' && side === 'after' ? 'inside' : side, place: to };
    }
    const last = rows[rows.length - 1];
    return last ? { key: last.key, side: 'end', place: BACK_PLACE } : null;
  };
  const up = (e: ReactPointerEvent): void => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return pick(drag.row, e);
    if (drag.drop) place(carried(drag.row), drag.drop.place);
  };

  // ------------------------------------------------------------------ teclado

  const keyDown = (r: LayerRow, e: ReactKeyboardEvent): void => {
    if (e.target !== e.currentTarget) return;
    const i = rows.indexOf(r);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      if (!isOn(r)) onSelect(r.ids);
      else (e.key === 'ArrowUp' ? higher : lower)?.();
    } else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === 'ArrowDown') focusRow(rows[i + 1]);
    else if (e.key === 'ArrowUp') focusRow(rows[i - 1]);
    else if (e.key === 'Home') focusRow(rows[0]);
    else if (e.key === 'End') focusRow(rows[rows.length - 1]);
    else if (e.key === 'ArrowRight') {
      if (r.expandable && !r.open) toggleOpen(r);
      else if (r.expandable) focusRow(rows[i + 1]);
    } else if (e.key === 'ArrowLeft') {
      if (r.expandable && r.open) toggleOpen(r);
      else focusRow(rows.slice(0, i).reverse().find((x) => x.depth < r.depth));
    } else if (e.key === 'Enter' || e.key === ' ') pick(r, e);
    else if (e.key === 'F2' && actions) setRenaming(r.key);
    else if (e.key === 'Escape' && drag) setDrag(null);
    else if (e.key === 'Escape') onSelect([]);
    else return;
    e.preventDefault();
  };

  // numa lista, subir no painel é vir antes na tela; entre itens soltos, é vir para a frente
  const inList = selected.some((id) => rows.find((r) => r.kind === 'item' && r.id === id)?.parent);
  const higher = inList ? actions?.backward : actions?.forward;
  const lower = inList ? actions?.forward : actions?.backward;
  const name = (r: LayerRow): string => (r.element ? elementName(r.element, t) : r.id);
  const mark = (r: LayerRow, key: 'locked' | 'hidden', on: string, off: string, icons: [string, string]): ReactNode => {
    const value = r[key];
    const inherited = r.inherited[key];
    return (
      <IconButton
        className={`me-mark${value || inherited ? ' me-marked' : ''}`}
        label={t(`studio/menu/${value ? off : on}`, { id: name(r) })}
        icon={<Icon name={value || inherited ? icons[1] : icons[0]} />}
        pressed={value}
        disabled={!actions || inherited}
        tabIndex={r === current ? 0 : -1}
        onClick={() => actions?.mark(r.ids, key, !value)}
      />
    );
  };

  return (
    <section className="me-layers" aria-label={t('studio/menu/layers_title')}>
      <div className="me-side-head">
        <h3>{t('studio/menu/layers_title')}</h3>
        <span className="me-layer-tools">
          <IconButton label={t('studio/menu/group_do')} icon={<Icon name="group" />} disabled={!actions?.group} onClick={() => actions?.group?.()} />
          <IconButton label={t(inList ? 'studio/menu/list_before' : 'studio/menu/bring_forward')} icon={<Icon name="forward" />} disabled={!higher} onClick={() => higher?.()} />
          <IconButton label={t(inList ? 'studio/menu/list_after' : 'studio/menu/send_backward')} icon={<Icon name="backward" />} disabled={!lower} onClick={() => lower?.()} />
        </span>
      </div>
      <ul ref={tree} role="tree" aria-multiselectable="true" aria-label={t('studio/menu/layers_title')} className="me-tree" onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        {rows.map((r) => {
          const mine = drag?.drop?.key === r.key ? drag.drop.side : null;
          return (
            <li
              key={r.key}
              role="treeitem"
              data-layer={r.key}
              aria-level={r.depth + 1}
              aria-selected={isOn(r)}
              aria-expanded={r.expandable ? r.open : undefined}
              aria-label={name(r)}
              tabIndex={r === current ? 0 : -1}
              title={r.kind === 'item' ? r.id : undefined}
              className={`me-layer-row${isOn(r) ? ' me-on' : ''}${r.hidden || r.inherited.hidden ? ' me-dim' : ''}${mine ? ` me-drop-${mine}` : ''}`}
              style={{ paddingLeft: 4 + r.depth * 14 }}
              onPointerDown={(e) => down(r, e)}
              onDoubleClick={(e) => actions && !(e.target as Element).closest('button, input') && setRenaming(r.key)}
              onContextMenu={() => !isOn(r) && onSelect(r.ids)}
              onFocus={(e) => e.target === e.currentTarget && setActive(r.key)}
              onKeyDown={(e) => keyDown(r, e)}
            >
              {r.expandable ? (
                <button type="button" className="me-fold" tabIndex={-1} aria-hidden="true" onClick={() => toggleOpen(r)}>
                  <Icon name={r.open ? 'open' : 'closed'} />
                </button>
              ) : (
                <span className="me-fold" />
              )}
              <Icon name={r.element ? String(r.element.type) : 'group'} />
              {renaming === r.key ? (
                <NameField
                  value={name(r)}
                  onDone={(value) => {
                    setRenaming(null);
                    focusRow(r);
                    if (value === null || value === name(r)) return;
                    if (r.kind === 'group') actions?.renameGroup(r.id, value);
                    else actions?.rename(r.id, value);
                  }}
                />
              ) : (
                <span className="me-layer-name">{name(r)}</span>
              )}
              {mark(r, 'hidden', 'hide_item', 'show_item', ['eye', 'eye_off'])}
              {mark(r, 'locked', 'lock_item', 'unlock_item', ['unlock', 'lock'])}
            </li>
          );
        })}
      </ul>
      {!rows.length && <p className="ps-desc">{t('studio/menu/layers_empty')}</p>}
      {children}
    </section>
  );
}

function NameField({ value, onDone }: { value: string; onDone: (value: string | null) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => field.current?.select(), []);
  const finish = (v: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={field}
      autoFocus
      className="me-layer-field"
      aria-label={t('studio/menu/item_name')}
      value={draft}
      maxLength={80}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(draft)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(draft);
        else if (e.key === 'Escape') finish(null);
      }}
    />
  );
}
