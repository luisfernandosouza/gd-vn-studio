import { useState } from 'react';
import { getValue } from '../document';
import { useT } from '../i18n';
import { Notice, SchemaForm } from '../ui';
import { runCommand, setField } from './commands';
import { useEditor, useEditorLite, type EditorContext, type EditorLiteContext } from './context';
import { useJsonDrafts } from './json-drafts';
import { InterpolatedTextarea } from './InterpolatedText';
import { effectMayFail, guardsFor } from './failure-hints';
import { FormatField, PluginOutcomes } from './PluginForm';
import { ConditionsEditor, EffectsEditor } from './LogicEditor';
import type { AudioChannel, FieldSpec } from './inspector-spec';
import { ActivityPicker, AssetPicker, CursorPicker, EndingPicker, EventPicker, ExpressionPicker, VariablePicker } from './pickers';
import type { Json, SceneNode } from './nodes';
import { TargetField } from './TargetField';

const FORMATS = {
  id: /^[a-z][a-z0-9_]{0,63}$/,
  varref: /^(global\.[a-z][a-z0-9_]*|character\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*|chapter\.[a-z][a-z0-9_]*|scene\.[a-z][a-z0-9_]*|plugin\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)$/,
} as const;

/**
 * Campo de texto que o schema só aceita num formato (#286). Enquanto o que foi digitado não vale, fica só no
 * campo (com o aviso) e nada é gravado: o documento nunca recebe um valor que o validador recusa.
 */
function FormatInput({ label, value, format, onWrite }: { label: string; value: string; format: 'id' | 'varref'; onWrite: (v: string) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const bad = draft !== null && draft !== '';
  return (
    <>
      <input
        aria-label={label}
        aria-invalid={bad || undefined}
        value={shown}
        onChange={(e) => {
          const v = e.target.value;
          if (v === '' || FORMATS[format].test(v)) {
            setDraft(null);
            onWrite(v);
          } else setDraft(v);
        }}
        onBlur={() => setDraft(null)}
      />
      {bad && <Notice tone="warning">{t(`studio/scene/format_${format}`)}</Notice>}
    </>
  );
}

const labelKey = (path: string): string => `studio/scene/f/${path.slice(1).replace(/\//g, '_').replace(/[@]/g, '')}`;

/** Texto traduzido de um valor de enum (F3.3): o valor cru nunca aparece na tela. */
const enumKey = (path: string, value: string): string => (path === '/censor' ? (value === 'only' ? 'studio/stream/only_censored' : 'studio/stream/only_uncensored') : `studio/scene/enum/${path.split('/').pop()}/${value}`);

function useWrite(ctx: Pick<EditorLiteContext, 'store' | 'sceneId'>, node: SceneNode, base: string, spec: FieldSpec) {
  const { store, sceneId } = ctx;
  const path = `${base}${spec.path}`;
  const read = (): unknown => getValue(node, path);
  const write = (value: unknown, coalesce = false): void => {
    const empty = value === '' || value === null || value === undefined;
    runCommand(store, setField, { sceneId, nodeId: node.id, path, value: spec.optional && empty ? undefined : value }, coalesce ? `${node.id}${path}` : undefined);
  };
  return { value: read(), write };
}

/**
 * Campo JSON (paliativo até os formulários da F3.12). O texto digitado só some quando grava ou quando o
 * autor descarta (F1.6, #266): JSON inválido ou recusado fica no campo com o motivo, mesmo trocando de passo.
 */
function JsonField({ value, onCommit, label, draftKey }: { value: unknown; onCommit: (v: unknown) => void; label: string; draftKey: string }) {
  const t = useT();
  const shown = value === undefined ? '' : JSON.stringify(value, null, 2);
  const draft = useJsonDrafts((s) => s.drafts[draftKey]);
  const setDraft = useJsonDrafts((s) => s.set);
  const commit = (): void => {
    if (!draft) return;
    let parsed: unknown;
    try {
      parsed = draft.text.trim() === '' ? undefined : JSON.parse(draft.text);
    } catch (e) {
      // o texto do motor vem em inglês; só a posição interessa
      const at = /position (\d+)/.exec(e instanceof Error ? e.message : '')?.[1];
      const line = at === undefined ? draft.text.split('\n').length : draft.text.slice(0, Number(at)).split('\n').length;
      setDraft(draftKey, { text: draft.text, error: t('studio/scene/json_invalid_line', { line }) });
      return;
    }
    try {
      onCommit(parsed);
      setDraft(draftKey, null);
    } catch (e) {
      setDraft(draftKey, { text: draft.text, error: t('studio/scene/json_refused', { detail: e instanceof Error ? e.message : String(e) }) });
    }
  };
  return (
    <>
      <textarea
        aria-label={label}
        data-native-undo
        aria-invalid={!!draft?.error}
        className="se-json"
        rows={3}
        value={draft ? draft.text : shown}
        onChange={(e) => setDraft(draftKey, { text: e.target.value, error: null })}
        onBlur={commit}
      />
      {draft?.error && <small role="alert">{draft.error}</small>}
      {draft && (
        <button type="button" className="se-json-discard" onClick={() => setDraft(draftKey, null)}>
          {t('studio/scene/json_discard')}
        </button>
      )}
    </>
  );
}

/** Um campo do inspetor, ligado a um comando do documento (cada edição vira passo de undo). */
/** `compact`: na linha do Roteiro, sem rótulo à vista e com a altura do texto. */
export function Field(props: FieldProps) {
  return LIGHT_KINDS.has(props.spec.kind) ? <LightField {...props} /> : <FullField {...props} />;
}

/** Campos que só precisam do documento e das personagens: não se redesenham a cada edição em outro passo (F6.2, #328). */
const LIGHT_KINDS = new Set<FieldSpec['kind']>(['text', 'textarea', 'number', 'bool', 'enum', 'character']);

interface FieldProps {
  node: SceneNode;
  spec: FieldSpec;
  base?: string;
  compact?: boolean;
}

function LightField(props: FieldProps) {
  const lite = useEditorLite();
  return <FieldBody {...props} ctx={lite as FieldCtx} />;
}

function FullField(props: FieldProps) {
  const ctx = useEditor();
  return <FieldBody {...props} ctx={{ ...ctx, interpVars: ctx.variables }} />;
}

type FieldCtx = EditorLiteContext & Partial<Omit<EditorContext, keyof EditorLiteContext>>;

function FieldBody({ node, spec, base = '', compact, ctx }: FieldProps & { ctx: FieldCtx }) {
  const t = useT();
  const { value, write } = useWrite(ctx, node, base, spec);
  const label = t(labelKey(spec.path));
  const str = typeof value === 'string' ? value : '';
  const none = <option value="">—</option>;
  let control;
  switch (spec.kind) {
    case 'text':
      control = spec.format ? (
        <FormatInput key={`${node.id}${base}${spec.path}`} label={label} value={str} format={spec.format} onWrite={(v) => write(v, true)} />
      ) : (
        <input aria-label={label} value={str} onChange={(e) => write(e.target.value, true)} />
      );
      break;
    case 'textarea':
      control = <InterpolatedTextarea label={label} value={str} variables={ctx.interpVars} onChange={write} rows={compact ? 1 : 3} />;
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
              {t(enumKey(spec.path, o))}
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
    case 'asset': {
      const channel = spec.channel ?? (spec.owner ? (getValue(node, spec.owner) as AudioChannel | undefined) : undefined);
      control = <AssetPicker label={label} value={str} kinds={spec.assets ?? 'any'} channel={channel} onChange={(v) => write(v)} />;
      break;
    }
    case 'set':
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {none}
          {(ctx.sets ?? []).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      );
      break;
    case 'expression': {
      const owner = spec.owner ? getValue(node, spec.owner) : undefined;
      control = <ExpressionPicker label={label} characterId={typeof owner === 'string' ? owner : ''} value={str} onChange={(v) => write(v)} />;
      break;
    }
    case 'ending':
      control = <EndingPicker label={label} value={str} onChange={(v) => write(v)} />;
      break;
    case 'event':
      control = <EventPicker label={label} value={str} onChange={(v) => write(v)} />;
      break;
    case 'cursor':
      control = <CursorPicker label={label} value={str} onChange={(v) => write(v)} />;
      break;
    case 'activity':
      control = <ActivityPicker label={label} value={str} onChange={(v) => write(v, true)} />;
      break;
    case 'variable':
      control = <VariablePicker label={label} value={str} onChange={(v) => write(v)} />;
      break;
    case 'node': {
      if (spec.scenes) {
        const owner = base ? (getValue(node, base) as Json | undefined) : undefined;
        control = <TargetField ctx={ctx as EditorContext} node={node} path={`${base}${spec.path}`} label={label} required={!spec.optional} suggestedTitle={String(owner?.text ?? owner?.label ?? '')} />;
        break;
      }
      control = (
        <select aria-label={label} value={str} onChange={(e) => write(e.target.value)}>
          {none}
          {(ctx.nodeIds ?? [])
            .filter((id) => id !== node.id)
            .map((id) => (
              <option key={id} value={id}>
                {ctx.nodeLabels?.[id]}
              </option>
            ))}
        </select>
      );
      break;
    }
    case 'json':
      control = <JsonField label={label} value={value} draftKey={`${ctx.sceneId}/${node.id}${base}${spec.path}`} onCommit={(v) => write(v)} />;
      break;
    case 'conditions':
      control = <ConditionsEditor value={value} onChange={(v, typing) => write(Array.isArray(v) && v.length === 0 && spec.optional ? undefined : v, typing)} />;
      break;
    case 'effects': {
      const risky = (Array.isArray(value) ? (value as Json[]) : []).filter((e) => effectMayFail(e, ctx.variables ?? []));
      const inItem = base.startsWith('/options') || base.startsWith('/hotspots');
      const guards = risky.flatMap((e) => guardsFor(e, ctx.variables ?? []));
      control = (
        <>
          <EffectsEditor value={value} onChange={(v, typing) => write(v.length === 0 && spec.optional ? undefined : v, typing)} />
          {risky.length > 0 && !inItem && node.type === 'effects' && !node.on_fail && <Notice tone="info">{t('studio/scene/hint/may_fail_node')}</Notice>}
          {risky.length > 0 && inItem && getValue(node, `${base}/enabled_if`) === undefined && (
            <Notice tone="info">
              {t('studio/scene/hint/may_fail_item')}{' '}
              {guards.length > 0 && (
                <button type="button" onClick={() => runCommand(ctx.store, setField, { sceneId: ctx.sceneId, nodeId: node.id, path: `${base}/enabled_if`, value: guards })}>
                  {t('studio/scene/hint/suggest_enabled_if')}
                </button>
              )}
            </Notice>
          )}
        </>
      );
      break;
    }
    case 'params': {
      const def = ctx.activityDefs?.[String((node as Json).activity ?? '')];
      control = def?.params_schema?.properties ? (
        <SchemaForm schema={def.params_schema} value={value} onChange={(v, typing) => write(v, typing)} renderFormat={(format, slot) => <FormatField format={format} slot={slot} />} />
      ) : (
        <JsonField label={label} value={value} draftKey={`${ctx.sceneId}/${node.id}${base}${spec.path}`} onCommit={(v) => write(v)} />
      );
      break;
    }
    case 'onresult': {
      const obj = (value ?? {}) as Record<string, unknown>;
      const save = (next: Record<string, unknown>, typing?: boolean): void => write(Object.keys(next).length === 0 ? undefined : next, typing);
      const def = ctx.activityDefs?.[String((node as Json).activity ?? '')];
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
          {def ? (
            <PluginOutcomes def={def} value={obj} nodeId={node.id} onChange={(next) => save(next)} />
          ) : (
            <>
              {String((node as Json).activity ?? '') !== '' && <Notice tone="info">{t('studio/scene/outcome/no_manifest')}</Notice>}
              <JsonField
                label={t('studio/scene/f/outcomes')}
                draftKey={`${ctx.sceneId}/${node.id}${base}${spec.path}/outcomes`}
                value={obj.outcomes}
                onCommit={(v) => {
                  const { outcomes: _drop, ...rest } = obj;
                  void _drop;
                  save(v === undefined ? rest : { ...rest, outcomes: v });
                }}
              />
            </>
          )}
        </>
      );
      break;
    }
  }
  if (spec.kind === 'conditions' || spec.kind === 'effects' || spec.kind === 'onresult' || (spec.kind === 'params' && ctx.activityDefs?.[String((node as Json).activity ?? '')]?.params_schema?.properties))
    return (
      <div className="se-field se-logic" role="group" aria-label={label}>
        <span>{label}</span>
        {control}
      </div>
    );
  return (
    <label className="se-field">
      {!compact && <span>{label}</span>}
      {control}
    </label>
  );
}

export type { Json };
