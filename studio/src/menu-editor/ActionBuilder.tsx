import { useState } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { SelectField, CheckField } from '../settings/fields';
import { ACTION_SPECS, SETTINGS, TRIGGER_LABEL, defaultAction, describeAction, screenIds, specOf, targetsOf, type ParamSpec } from './actions';
import { actionsOf, addAction, moveAction, removeAction, setAction, type ActionList, type ActionOwner, type Json } from './model';
import { settingName } from './sections';
import { screenName } from './names';
import { Draft, DraftNumber } from './shared';
import type { Run } from './use-doc';

const ANIMATIONS = ['fade', 'slide', 'scale', 'pulse', 'float', 'shake', 'rotate', 'blink'];

/**
 * Lista de ações como frases ("Ao clicar: abrir a tela “settings”"). Cada linha tem o tipo da ação e
 * os parâmetros dela; em hotspot de cenário só aparecem as ações cosméticas (§5.1, U004).
 */
export function ActionBuilder({ doc, owner, list, run, screen, cosmeticOnly }: { doc: LogicalDocument; owner: ActionOwner; list: ActionList; run: Run; screen: Json | null; cosmeticOnly?: boolean }) {
  const t = useT();
  const actions = actionsOf(doc, owner, list);
  const [toAdd, setToAdd] = useState('open_screen');
  const specs = ACTION_SPECS.filter((s) => !cosmeticOnly || s.cosmetic);
  const choice = specs.some((s) => s.do === toAdd) ? toAdd : (specs[0]?.do ?? '');
  const setId = owner.kind === 'hotspot' ? owner.setId : undefined;
  const targets = targetsOf(doc, screen, setId);

  return (
    <fieldset className="ps-section me-actions" aria-label={TRIGGER_LABEL[list]}>
      <legend>{TRIGGER_LABEL[list] ?? list}</legend>
      {actions.length === 0 && <p className="ps-desc">{t('studio/menu/nothing_yet')}</p>}
      <ol className="me-action-list">
        {actions.map((a, i) => {
          const spec = specOf(String(a.do));
          return (
            <li key={i}>
              <p className="me-phrase">{describeAction(list, a)}</p>
              <SelectField
                label={t('studio/menu/action_n', { n: i + 1 })}
                value={String(a.do)}
                options={specs.map((s) => ({ value: s.do, label: s.label }))}
                onChange={(v) => run(setAction, { owner, list, index: i, action: defaultAction(v, { screen: screenIds(doc)[0], target: targets[0]?.value }) })}
              />
              {spec?.params.map((p) => (
                <Param key={p.name} spec={p} action={a} doc={doc} targets={targets} onChange={(value) => run(setAction, { owner, list, index: i, field: p.name, value })} />
              ))}
              <div className="ps-inline">
                <button type="button" disabled={i === 0} onClick={() => run(moveAction, { owner, list, index: i, toIndex: i - 1 })}>
                  {t('studio/menu/up_n', { n: i + 1 })}
                </button>
                <button type="button" disabled={i === actions.length - 1} onClick={() => run(moveAction, { owner, list, index: i, toIndex: i + 1 })}>
                  {t('studio/menu/down_n', { n: i + 1 })}
                </button>
                <button type="button" onClick={() => run(removeAction, { owner, list, index: i })}>
                  {t('studio/menu/remove_n', { n: i + 1 })}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="ps-inline">
        <SelectField label={t('studio/menu/new_action')} value={choice} options={specs.map((s) => ({ value: s.do, label: s.label }))} onChange={setToAdd} />
        <button type="button" onClick={() => run(addAction, { owner, list, action: defaultAction(choice, { screen: screenIds(doc)[0], target: targets[0]?.value }) })}>
          {t('studio/menu/add_action', { trigger: TRIGGER_LABEL[list] ?? list })}
        </button>
      </div>
    </fieldset>
  );
}

function Param({ spec, action, doc, targets, onChange }: { spec: ParamSpec; action: Json; doc: LogicalDocument; targets: { value: string; label: string }[]; onChange: (v: unknown) => void }) {
  const t = useT();
  const value = action[spec.name];
  const label = spec.label;
  switch (spec.kind) {
    case 'screen':
      return <SelectField label={label} value={String(value ?? '')} options={[...new Set([String(value ?? ''), ...screenIds(doc)])].filter(Boolean).map((s) => ({ value: s, label: screenName(doc.ui[s] ?? { id: s }, t) }))} onChange={onChange} />;
    case 'target': {
      const known = targets.some((x) => x.value === value);
      const options = [...(known || !value ? [] : [{ value: String(value), label: String(value) }]), ...targets];
      return <SelectField label={label} value={String(value ?? '')} options={[{ value: '', label: t('studio/menu/choose') }, ...options]} onChange={(v) => onChange(v)} />;
    }
    case 'setting':
      return <SelectField label={label} value={String(value ?? '')} options={SETTINGS.map((s) => ({ value: s, label: settingName(t, s) }))} onChange={onChange} />;
    case 'asset':
      return <Draft label={label} value={String(value ?? '')} list="me-assets" onCommit={onChange} />;
    case 'boolean':
      return <CheckField label={label} checked={value !== false} onChange={(v) => onChange(v ? undefined : false)} />;
    case 'integer':
      return <DraftNumber label={label} value={typeof value === 'number' ? value : undefined} min={1} max={99} onCommit={onChange} />;
    case 'states':
      return <Draft label={label} value={((value ?? []) as string[]).join(', ')} onCommit={(v) => onChange(v.split(',').map((s) => s.trim()).filter(Boolean))} />;
    case 'value':
      return (
        <Draft
          label={label}
          value={JSON.stringify(value ?? '')}
          hint={t('studio/menu/value_hint')}
          onCommit={(v) => {
            try {
              onChange(JSON.parse(v));
            } catch {
              onChange(v);
            }
          }}
        />
      );
    case 'animation': {
      const anim = (value ?? { kind: 'pulse' }) as Json;
      return <SelectField label={label} value={String(anim.kind ?? 'pulse')} options={ANIMATIONS.map((a) => ({ value: a, label: a }))} onChange={(k) => onChange({ ...anim, kind: k })} />;
    }
    default:
      return <Draft label={label} value={String(value ?? '')} onCommit={onChange} />;
  }
}
