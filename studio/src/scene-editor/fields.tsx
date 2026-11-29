import { useState } from 'react';
import { getValue } from '../document';
import { useT } from '../i18n';
import { runCommand, setField } from './commands';
import { useEditor } from './context';
import { ConditionsEditor, EffectsEditor } from './LogicEditor';
import type { FieldSpec } from './inspector-spec';
import type { Json, SceneNode } from './nodes';

const labelKey = (path: string): string => `studio/scene/f/${path.slice(1).replace(/\//g, '_').replace(/[@]/g, '')}`;

function useWrite(node: SceneNode, base: string, spec: FieldSpec) {
  const { store, sceneId } = useEditor();
  const path = `${base}${spec.path}`;
  const read = (): unknown => getValue(node, path);
  const write = (value: unknown, coalesce = false): void => {
    const empty = value === '' || value === null || value === undefined;
    runCommand(store, setField, { sceneId, nodeId: node.id, path, value: spec.optional && empty ? undefined : value }, coalesce ? `${node.id}${path}` : undefined);
  };
  return { value: read(), write };
}

function JsonField({ value, onCommit, label }: { value: unknown; onCommit: (v: unknown) => void; label: string }) {
  const t = useT();
  const shown = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  return (
    <>
      <textarea
        aria-label={label}
        aria-invalid={error}
        className="se-json"
        rows={3}
        value={draft ?? shown}
        onChange={(e) => {
          setDraft(e.target.value);
          setError(false);
        }}
        onBlur={() => {
          if (draft === null) return;
          try {
            onCommit(draft.trim() === '' ? undefined : JSON.parse(draft));
            setDraft(null);
          } catch {
            setError(true);
          }
        }}
      />
      {error && <small role="alert">{t('studio/scene/json_invalid')}</small>}
    </>
  );
}

/** Um campo do inspetor, ligado a um comando do documento (cada edição vira passo de undo). */
export function Field({ node, spec, base = '' }: { node: SceneNode; spec: FieldSpec; base?: string }) {
  const t = useT();
  const ctx = useEditor();
  const { value, write } = useWrite(node, base, spec);
  const label = t(labelKey(spec.path));
  const str = typeof value === 'string' ? value : '';
  const none = <option value="">—</option>;
  let control;
  switch (spec.kind) {
    case 'text':
      control = <input aria-label={label} value={str} onChange={(e) => write(e.target.value, true)} />;
      break;
    case 'textarea':
      control = <textarea aria-label={label} rows={3} value={str} onChange={(e) => write(e.target.value, true)} />;
      break;
    case 'number':
      control = (
        <input
          aria-label={label}
          type="number"
          min={spec.min}
          max={spec.max}
          step="any"
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => write(e.target.value === '' ? undefined : Number(e.target.value), true)}
        />
      );
      break;
    case 'bool':
      control = (
        <select aria-label={label} value={typeof value === 'boolean' ? String(value) : ''} onChange={(e) => write(e.target.value === '' ? undefined : e.target.value === 'true')}>
          {none}
          <option value="true">✓</option>
          <option value="false">✗</option>
        </select>
      );
      break;
    case 'enum':
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {spec.optional && none}
          {spec.options?.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
      break;
    case 'character':
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {none}
          {node.type === 'hide' && <option value="*">*</option>}
          {ctx.characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      );
      break;
    case 'asset':
    case 'set':
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {none}
          {(spec.kind === 'asset' ? ctx.assets : ctx.sets).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      );
      break;
    case 'node':
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {none}
          {ctx.nodeIds
            .filter((id) => id !== node.id)
            .map((id) => (
              <option key={id} value={id}>
                {ctx.nodeLabels[id]}
              </option>
            ))}
        </select>
      );
      break;
    case 'json':
      control = <JsonField label={label} value={value} onCommit={(v) => write(v)} />;
      break;
    case 'conditions':
      control = <ConditionsEditor value={value} onChange={(v, typing) => write(Array.isArray(v) && v.length === 0 && spec.optional ? undefined : v, typing)} />;
      break;
    case 'effects':
      control = <EffectsEditor value={value} onChange={(v, typing) => write(v.length === 0 && spec.optional ? undefined : v, typing)} />;
      break;
    case 'onresult': {
      const obj = (value ?? {}) as Record<string, unknown>;
      const save = (next: Record<string, unknown>, typing?: boolean): void => write(Object.keys(next).length === 0 ? undefined : next, typing);
      control = (
        <>
          <EffectsEditor
            allowResult
            value={obj.effects}
            onChange={(list, typing) => {
              const { effects: _drop, ...rest } = obj;
              void _drop;
              save(list.length ? { ...rest, effects: list } : rest, typing);
            }}
          />
          <JsonField
            label={t('studio/scene/f/outcomes')}
            value={obj.outcomes}
            onCommit={(v) => {
              const { outcomes: _drop, ...rest } = obj;
              void _drop;
              save(v === undefined ? rest : { ...rest, outcomes: v });
            }}
          />
        </>
      );
      break;
    }
  }
  if (spec.kind === 'conditions' || spec.kind === 'effects' || spec.kind === 'onresult')
    return (
      <div className="se-field se-logic" role="group" aria-label={label}>
        <span>{label}</span>
        {control}
      </div>
    );
  return (
    <label className="se-field">
      <span>{label}</span>
      {control}
    </label>
  );
}

export type { Json };
