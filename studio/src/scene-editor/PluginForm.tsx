import { useState } from 'react';
import { useT } from '../i18n';
import { Notice, type FormatSlot } from '../ui';
import { useEditor, type ActivityDef } from './context';
import type { Json } from './nodes';
import { AssetPicker, DeclaredPicker, type AssetKinds } from './pickers';

/**
 * Formatos `vn-*` do `params_schema` de uma atividade (spec 03 §6) com os seletores do projeto: o autor escolhe
 * variável, asset, cena ou personagem pelo nome, não digita o id. Formato desconhecido volta ao campo de texto.
 */
export function FormatField({ format, slot }: { format: string; slot: FormatSlot }) {
  const t = useT();
  const ctx = useEditor();
  const { label, value, onChange, schema } = slot;
  if (format === 'vn-asset') {
    const type = String(schema['vn-asset-type'] ?? '');
    const kinds: AssetKinds = type.startsWith('audio') ? 'audio' : ['image', 'sprite', 'background'].includes(type) ? 'image' : 'any';
    return <AssetPicker label={label} value={value} kinds={kinds} onChange={onChange} />;
  }
  if (format === 'vn-variable') {
    const type = String(schema['vn-variable-type'] ?? '');
    const vars = ctx.variables.filter((v) => !type || v.type === type);
    return (
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {value !== '' && !vars.some((v) => v.id === value) && <option value={value}>{t('studio/scene/picker/missing', { name: value })}</option>}
        {vars.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
    );
  }
  if (format === 'vn-scene') return <DeclaredPicker label={label} value={value} options={ctx.scenes.map((s) => ({ value: s.id, label: s.title }))} emptyHint="—" onChange={onChange} />;
  if (format === 'vn-character') return <DeclaredPicker label={label} value={value} options={ctx.characters.map((c) => ({ value: c.id, label: c.name }))} emptyHint="—" onChange={onChange} />;
  return <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/**
 * "Para onde ir" por desfecho, com o rótulo do manifesto (`outcome_labels`, não o nome técnico), o aviso de pular
 * (`skippable`/`default_outcome`) e os efeitos sugeridos (`suggested_effects`) como frases (F3.12, #304).
 */
export function PluginOutcomes({
  def,
  value,
  nodeId,
  onChange,
}: {
  def: ActivityDef;
  value: Record<string, unknown>;
  nodeId: string;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const t = useT();
  const ctx = useEditor();
  const [pending, setPending] = useState<string | null>(null);
  const outcomes = (value.outcomes ?? {}) as Record<string, unknown>;
  const labelOf = (o: string): string => def.outcome_labels[o] ?? o;
  const setOutcome = (o: string, target: string): void => {
    const next = { ...outcomes };
    if (target === '') delete next[o];
    else next[o] = target;
    const { outcomes: _drop, ...rest } = value;
    void _drop;
    onChange(Object.keys(next).length ? { ...rest, outcomes: next } : rest);
  };
  const skipTarget = def.default_outcome;
  const effects = Array.isArray(value.effects) ? (value.effects as Json[]) : [];
  // A sugestão traz a conta pronta; quem escolhe a variável é o autor (plugin.schema: "o autor só escolhe a variável").
  const pendingDef = def.suggested_effects.find((e) => e.id === pending);
  const candidates = pendingDef ? ctx.variables.filter((v) => v.writable && (v.type === pendingDef.variable_type || (pendingDef.variable_type === 'number' && v.type === 'integer'))) : [];
  const addSuggestion = (variable: string): void => {
    if (!pendingDef || !variable) return;
    onChange({ ...value, effects: [...effects, { op: pendingDef.op, variable, value: pendingDef.value }] });
    setPending(null);
  };
  return (
    <>
      <fieldset className="se-outcomes">
        <legend>{t('studio/scene/outcome/where')}</legend>
        {def.outcomes.map((o) => (
          <label key={o} className="se-field">
            <span>{labelOf(o)}</span>
            <select aria-label={labelOf(o)} value={typeof outcomes[o] === 'string' ? String(outcomes[o]) : ''} onChange={(e) => setOutcome(o, e.target.value)}>
              <option value="">{t('studio/scene/outcome/continue')}</option>
              {ctx.nodeIds
                .filter((id) => id !== nodeId)
                .map((id) => (
                  <option key={id} value={id}>
                    {ctx.nodeLabels[id]}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </fieldset>
      {def.skippable && skipTarget && (
        <Notice tone="info">
          {typeof outcomes[skipTarget] === 'string' && outcomes[skipTarget] !== ''
            ? t('studio/scene/outcome/skip_warning', { outcome: labelOf(skipTarget) })
            : t('studio/scene/outcome/skip_unwired', { outcome: labelOf(skipTarget) })}
        </Notice>
      )}
      {def.suggested_effects.length > 0 && (
        <>
          <select aria-label={t('studio/scene/outcome/suggestions')} value={pending ?? ''} onChange={(e) => setPending(e.target.value || null)}>
            <option value="">{t('studio/scene/outcome/suggestions')}</option>
            {def.suggested_effects.map((sg) => (
              <option key={sg.id} value={sg.id}>
                {sg.label}
              </option>
            ))}
          </select>
          {pendingDef &&
            (candidates.length === 0 ? (
              <Notice tone="warning">{t('studio/scene/outcome/no_variable', { type: pendingDef.variable_type, label: pendingDef.label })}</Notice>
            ) : (
              <label className="se-field">
                <span>{t('studio/scene/outcome/pick_variable', { label: pendingDef.label })}</span>
                <select aria-label={t('studio/scene/outcome/pick_variable', { label: pendingDef.label })} value="" onChange={(e) => addSuggestion(e.target.value)}>
                  <option value="">—</option>
                  {candidates.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
        </>
      )}
    </>
  );
}
