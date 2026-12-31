import type { ReactNode } from 'react';
import { useT } from '../i18n';
import type { Json } from './model';
import { elementName } from './names';
import type { ScreenActions } from './screen-actions';
import type { Sections } from './sections';
import { Draft, DraftNumber } from './shared';

export function Section({ id, title, sections, disabled, children }: { id: string; title: string; sections: Sections; /** Item bloqueado: os campos aparecem, mas não mudam. */ disabled?: boolean; children: ReactNode }) {
  const open = sections.open[id] ?? false;
  return (
    <details className="me-section" open={open} onToggle={(e) => e.currentTarget.open !== open && sections.toggle(id, e.currentTarget.open)}>
      <summary>{title}</summary>
      <fieldset className="me-section-body" disabled={disabled}>
        {children}
      </fieldset>
    </details>
  );
}

/** Topo das propriedades de um item: o tipo, o nome que o autor vê nas camadas e o aviso do cadeado. */
export function ItemHead({ item, type, actions, locked }: { item: Json; type: string; actions: ScreenActions | null; locked: boolean }) {
  const t = useT();
  const id = String(item.id);
  return (
    <>
      <h3>{type}</h3>
      <Draft label={t('studio/menu/item_name')} value={elementName(item, t)} onCommit={(v) => actions?.rename(id, v)} />
      {locked && (
        <p className="ps-desc me-locked-note">
          {t('studio/menu/locked_note')}{' '}
          <button type="button" onClick={() => actions?.unlock(id)}>
            {t('studio/menu/unlock')}
          </button>
        </p>
      )}
    </>
  );
}

/** Retângulo de uma área clicável em pixels; polígono e área por camada continuam como estão no arquivo. */
export function HotspotArea({ element, base, onChange }: { element: Json; base: [number, number]; onChange: (area: Json) => void }) {
  const t = useT();
  const area = (element.area ?? {}) as Json;
  if (!Array.isArray(area.rect)) return <p className="ps-desc">{t('studio/menu/area_fixed')}</p>;
  const px = (area.rect as number[]).map((v, i) => Math.round(v * base[i % 2 === 0 ? 0 : 1]));
  const field = (i: number, label: string) => (
    <DraftNumber
      label={label}
      value={px[i]}
      min={i < 2 ? undefined : 1}
      onCommit={(v) => {
        if (v === undefined) return;
        const rect = [...(area.rect as number[])];
        rect[i] = Number(Math.min(1, Math.max(0, v / base[i % 2 === 0 ? 0 : 1])).toFixed(4));
        onChange({ ...area, rect });
      }}
    />
  );
  return (
    <>
      <div className="me-pair">
        {field(0, t('studio/menu/pos_x'))}
        {field(1, t('studio/menu/pos_y'))}
      </div>
      <div className="me-pair">
        {field(2, t('studio/menu/width_px'))}
        {field(3, t('studio/menu/height_px'))}
      </div>
    </>
  );
}
