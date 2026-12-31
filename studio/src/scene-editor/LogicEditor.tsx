import { useT } from '../i18n';
import { IconButton } from '../ui';
import { useEditor } from './context';
import { ConditionEventPicker } from './pickers';
import {
  EFFECT_OPS,
  FN_ARITY,
  FUNCTIONS,
  VAR_GROUPS,
  childrenOf,
  comparisonFor,
  compatible,
  condKind,
  convertGroup,
  defaultFor,
  exprKind,
  fnArgs,
  fromItems,
  isListOp,
  literalType,
  needsValue,
  newEffect,
  newExpr,
  opsForType,
  operatorsFor,
  reshapeEffect,
  resolveVar,
  toItems,
  withChildren,
  type ExprKind,
  type FnName,
  type VarInfo,
  type VarType,
} from './logic';
import type { Json } from './nodes';

/**
 * Condition Editor e efeitos em frases (M6-06; Req §3.1; Data Model §5 e §6). Tudo grava o JSON do
 * schema; o autor só escolhe variável, comparação e valor. Cada alteração chama `onChange` com o
 * valor inteiro do campo; `typing` marca digitação, que o chamador junta num único passo de undo.
 */
type Change<T> = (value: T, typing?: boolean) => void;

const FN_SYMBOL: Partial<Record<FnName, string>> = { add: '+', sub: '−', mul: '×', div: '÷' };

function VarSelect({ vars, value, onChange, label, hint }: { vars: VarInfo[]; value: string; onChange: (v: VarInfo) => void; label: string; hint?: VarType }) {
  const t = useT();
  const current = value && !vars.some((v) => v.id === value) ? resolveVar(vars, value, hint) : null;
  const all = current ? [...vars, current] : vars;
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(resolveVar(all, e.target.value, hint))}>
      {!value && <option value="">{t('studio/logic/pick_variable')}</option>}
      {VAR_GROUPS.map((g) => {
        const items = all.filter((v) => v.group === g);
        return items.length ? (
          <optgroup key={g} label={t(`studio/logic/group/${g}`)}>
            {items.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </select>
  );
}

/** Campo de valor adequado ao tipo: caixa de seleção, número com os limites da variável, lista do enum. */
function LiteralInput({ type, info, value, onChange, label }: { type: VarType | 'any'; info?: VarInfo; value: unknown; onChange: Change<unknown>; label: string }) {
  if (type === 'boolean')
    return (
      <select aria-label={label} value={String(value === true)} onChange={(e) => onChange(e.target.value === 'true')}>
        <option value="true">✓</option>
        <option value="false">✗</option>
      </select>
    );
  if (type === 'integer' || type === 'number')
    return (
      <input
        aria-label={label}
        type="number"
        min={info?.min}
        max={info?.max}
        step={type === 'integer' ? 1 : 'any'}
        value={typeof value === 'number' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value), true)}
      />
    );
  if (type === 'enum' && info?.values)
    return (
      <select aria-label={label} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
        {!info.values.includes(String(value ?? '')) && <option value={String(value ?? '')}>{String(value ?? '')}</option>}
        {info.values.map((o) => (
          <option key={o} value={o}>
            {info.labels?.[o] ?? o}
          </option>
        ))}
      </select>
    );
  return <input aria-label={label} value={value === undefined || value === null ? '' : String(value)} onChange={(e) => onChange(type === 'any' && e.target.value.trim() !== '' && !Number.isNaN(Number(e.target.value)) ? Number(e.target.value) : e.target.value, true)} />;
}

// ---- condições -------------------------------------------------------------------------------

function ListInput({ info, value, onChange, label }: { info: VarInfo; value: unknown[]; onChange: Change<unknown[]>; label: string }) {
  if (info.type === 'enum' && info.values)
    return (
      <select
        aria-label={label}
        multiple
        value={value.map(String)}
        onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value))}
      >
        {info.values.map((o) => (
          <option key={o} value={o}>
            {info.labels?.[o] ?? o}
          </option>
        ))}
      </select>
    );
  const numeric = info.type === 'integer' || info.type === 'number';
  return (
    <input
      aria-label={label}
      value={value.join(', ')}
      onChange={(e) =>
        onChange(
          e.target.value
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s !== '')
            .map((s) => (numeric && !Number.isNaN(Number(s)) ? Number(s) : s)),
          true,
        )
      }
    />
  );
}

function Comparison({ value, onChange }: { value: Json; onChange: Change<Json> }) {
  const t = useT();
  const { variables } = useEditor();
  const op = String(value.operator ?? 'equals');
  const raw = value.value;
  const sample = Array.isArray(raw) ? raw[0] : raw;
  const hint = sample !== null && typeof sample === 'object' ? 'string' : literalType(sample);
  const info = resolveVar(variables, String(value.variable ?? ''), hint);
  const isVar = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  const opKey = (o: string): string => {
    if (info.type === 'boolean') return o === 'is_default' ? 'is_default' : 'true';
    const textual = info.type === 'string' || info.type === 'enum';
    const map: Record<string, string> = {
      equals: textual ? 'equals_str' : 'equals_num',
      not_equals: textual ? 'not_equals_str' : 'not_equals_num',
      greater_than: 'gt',
      greater_than_or_equal: 'gte',
      less_than: 'lt',
      less_than_or_equal: 'lte',
    };
    return map[o] ?? o;
  };
  const operators = operatorsFor(info.type);
  const unknownOp = !operators.includes(op);
  return (
    <div className="lg-row">
      <VarSelect
        vars={variables}
        value={String(value.variable ?? '')}
        label={t('studio/logic/aria/variable')}
        hint={hint}
        onChange={(v) => onChange(comparisonFor(v, operatorsFor(v.type).includes(op) ? op : 'equals'))}
      />
      {info.type === 'boolean' ? (
        <select
          aria-label={t('studio/logic/aria/comparison')}
          value={op === 'is_default' ? 'is_default' : raw === false ? 'false' : 'true'}
          onChange={(e) => onChange(e.target.value === 'is_default' ? comparisonFor(info, 'is_default') : { variable: info.id, operator: 'equals', value: e.target.value === 'true' })}
        >
          <option value="true">{t('studio/logic/op/true')}</option>
          <option value="false">{t('studio/logic/op/false')}</option>
          <option value="is_default">{t('studio/logic/op/is_default')}</option>
        </select>
      ) : (
        <>
          <select aria-label={t('studio/logic/aria/comparison')} value={op} onChange={(e) => onChange(comparisonFor(info, e.target.value))}>
            {unknownOp && <option value={op}>{op}</option>}
            {operators.map((o) => (
              <option key={o} value={o}>
                {t(`studio/logic/op/${opKey(o)}`)}
              </option>
            ))}
          </select>
          {op !== 'is_default' &&
            (isListOp(op) ? (
              <ListInput info={info} value={Array.isArray(raw) ? raw : []} label={t('studio/logic/aria/value')} onChange={(v, typing) => onChange({ ...value, value: v }, typing)} />
            ) : (
              <>
                <select
                  aria-label={t('studio/logic/aria/value_kind')}
                  value={isVar ? 'var' : 'literal'}
                  onChange={(e) =>
                    onChange({ ...value, value: e.target.value === 'var' ? { var: compatible(variables, info.type).find((v) => v.id !== info.id)?.id ?? '' } : defaultFor(info.type, info) })
                  }
                >
                  <option value="literal">{t('studio/logic/kind/literal')}</option>
                  <option value="var">{t('studio/logic/kind/other_variable')}</option>
                </select>
                {isVar ? (
                  <VarSelect
                    vars={compatible(variables, info.type)}
                    value={String((raw as { var?: string }).var ?? '')}
                    label={t('studio/logic/aria/value')}
                    hint={info.type}
                    onChange={(v) => onChange({ ...value, value: { var: v.id } })}
                  />
                ) : (
                  <LiteralInput type={info.type} info={info} value={raw} label={t('studio/logic/aria/value')} onChange={(v, typing) => onChange({ ...value, value: v }, typing)} />
                )}
              </>
            ))}
        </>
      )}
    </div>
  );
}

function AddBar({ onAdd }: { onAdd: (c: Json) => void }) {
  const t = useT();
  const { variables, scenes, sceneId, chapters } = useEditor();
  const first = variables[0];
  return (
    <div className="lg-add">
      <button type="button" disabled={!first} onClick={() => first && onAdd(comparisonFor(first, 'equals'))}>
        {t('studio/logic/add_condition')}
      </button>
      <button type="button" onClick={() => onAdd({ all: [] })}>
        {t('studio/logic/add_group')}
      </button>
      <select
        aria-label={t('studio/logic/shortcut')}
        value=""
        onChange={(e) => {
          const which = e.target.value;
          if (which === 'scene') {
            const s = scenes.find((x) => x.id !== sceneId) ?? scenes[0];
            if (s) onAdd({ variable: `sys.scenes.${s.id}.plays`, operator: 'greater_than', value: 0 });
          } else if (which === 'chapter') {
            const c = chapters[0];
            if (c) onAdd({ variable: `sys.chapters.${c.id}.completed`, operator: 'equals', value: true });
          } else if (which === 'event') onAdd({ event_since_last_selection: '' });
        }}
      >
        <option value="">{t('studio/logic/shortcut')}</option>
        <option value="scene">{t('studio/logic/shortcut/scene')}</option>
        <option value="chapter">{t('studio/logic/shortcut/chapter')}</option>
        <option value="event">{t('studio/logic/shortcut/event')}</option>
      </select>
    </div>
  );
}

function ConditionNode({ value, onChange, onRemove }: { value: Json; onChange: Change<Json>; onRemove?: () => void }) {
  const t = useT();
  const kind = condKind(value);
  const remove = onRemove && (
    <button type="button" aria-label={t('studio/scene/remove')} onClick={onRemove}>
      ✕
    </button>
  );
  if (kind === 'comparison' || kind === 'event')
    return (
      <div className="lg-node">
        {kind === 'comparison' ? (
          <Comparison value={value} onChange={onChange} />
        ) : (
          <label className="lg-row">
            <span>{t('studio/logic/event_phrase')}</span>
            <ConditionEventPicker label={t('studio/logic/aria/event')} value={String(value.event_since_last_selection ?? '')} onChange={(v) => onChange({ event_since_last_selection: v })} />
          </label>
        )}
        {remove}
      </div>
    );
  const kids = childrenOf(value);
  const setKids = (next: Json[]): void => onChange(withChildren(value, next));
  return (
    <div className="lg-node lg-group" data-group={kind}>
      <div className="lg-row">
        <select aria-label={t('studio/logic/aria/group')} value={kind} onChange={(e) => onChange(convertGroup(value, e.target.value as 'all' | 'any' | 'not'))}>
          {(['all', 'any', 'not'] as const).map((k) => (
            <option key={k} value={k}>
              {t(`studio/logic/${k}`)}
            </option>
          ))}
        </select>
        {remove}
      </div>
      <div className="lg-children">
        {kind !== 'not' && kids.length === 0 && <p className="lg-empty-group">{t('studio/logic/empty_group')}</p>}
        {kids.map((child, i) => (
          <ConditionNode
            key={i}
            value={child}
            onChange={(c, typing) => onChange(withChildren(value, kids.map((k, j) => (j === i ? c : k))), typing)}
            {...(kind !== 'not' && { onRemove: () => setKids(kids.filter((_, j) => j !== i)) })}
          />
        ))}
        {(kind !== 'not' || kids.length === 0) && <AddBar onAdd={(c) => setKids([...kids, c])} />}
      </div>
    </div>
  );
}

/**
 * Lista de condições (`conditions`, `visible_if`, `enabled_if`): "todas estas são verdadeiras" (Data Model §5).
 * `emptyText` diz o que a lista vazia faz onde ela é usada (o padrão fala de opções e pontos clicáveis).
 */
export function ConditionsEditor({ value, onChange, emptyText }: { value: unknown; onChange: Change<Json[] | Json>; emptyText?: string }) {
  const t = useT();
  const items = toItems(value);
  const set = (next: Json[], typing?: boolean): void => onChange(fromItems(value, next), typing);
  return (
    <div className="lg-conditions">
      {items.length === 0 && <p className="lg-always">{emptyText ?? t('studio/logic/always')}</p>}
      {items.map((c, i) => (
        <ConditionNode key={i} value={c} onChange={(n, typing) => set(items.map((x, j) => (j === i ? n : x)), typing)} onRemove={() => set(items.filter((_, j) => j !== i))} />
      ))}
      <AddBar onAdd={(c) => set([...items, c])} />
    </div>
  );
}

// ---- expressões e efeitos --------------------------------------------------------------------

function ExprEditor({ value, onChange, expected, info, allowResult }: { value: unknown; onChange: Change<unknown>; expected: VarType | 'any'; info?: VarInfo; allowResult: boolean }) {
  const t = useT();
  const { variables } = useEditor();
  const kind = exprKind(value);
  const o = (value ?? {}) as Json;
  const kinds: ExprKind[] = allowResult ? ['literal', 'var', 'fn', 'if', 'result'] : ['literal', 'var', 'fn', 'if'];
  const numericFn = expected === 'integer' || expected === 'number' || expected === 'any';
  return (
    <span className="lg-expr" data-expr={kind}>
      <select aria-label={t('studio/logic/aria/value_kind')} value={kind} onChange={(e) => onChange(newExpr(e.target.value as ExprKind, expected, variables))}>
        {kinds.map((k) => (
          <option key={k} value={k}>
            {t(`studio/logic/kind/${k}`)}
          </option>
        ))}
      </select>
      {kind === 'literal' && <LiteralInput type={expected} info={info} value={value} label={t('studio/logic/aria/value')} onChange={onChange} />}
      {kind === 'var' && (
        <VarSelect
          vars={expected === 'any' ? variables : compatible(variables, expected)}
          value={String(o.var ?? '')}
          label={t('studio/logic/aria/value')}
          hint={expected === 'any' ? undefined : expected}
          onChange={(v) => onChange({ var: v.id })}
        />
      )}
      {kind === 'fn' && (
        <>
          <select
            aria-label={t('studio/logic/aria/function')}
            value={String(o.fn)}
            onChange={(e) => onChange({ fn: e.target.value, args: fnArgs(e.target.value as FnName, (o.args as unknown[]) ?? []) })}
          >
            {FUNCTIONS.map((f) => (
              <option key={f} value={f}>
                {FN_SYMBOL[f] ? `${FN_SYMBOL[f]} (${f})` : f}
              </option>
            ))}
          </select>
          {((o.args as unknown[]) ?? []).map((arg, i, args) => (
            <span key={i} className="lg-arg">
              <ExprEditor
                value={arg}
                expected={o.fn === 'concat' ? 'any' : 'number'}
                allowResult={allowResult}
                onChange={(a, typing) => onChange({ ...o, args: args.map((x, j) => (j === i ? a : x)) }, typing)}
              />
              {args.length > FN_ARITY[o.fn as FnName][0] && (
                <button type="button" aria-label={t('studio/logic/remove_argument')} onClick={() => onChange({ ...o, args: args.filter((_, j) => j !== i) })}>
                  ✕
                </button>
              )}
            </span>
          ))}
          {((o.args as unknown[]) ?? []).length < FN_ARITY[o.fn as FnName][1] && (
            <button type="button" onClick={() => onChange({ ...o, args: [...((o.args as unknown[]) ?? []), numericFn ? 0 : ''] })}>
              {t('studio/logic/add_argument')}
            </button>
          )}
        </>
      )}
      {kind === 'if' && (
        <span className="lg-if">
          <ConditionsEditor value={o.if} onChange={(c, typing) => onChange({ ...o, if: c }, typing)} />
          <span>{t('studio/logic/then')}</span>
          <ExprEditor value={o.then} expected={expected} info={info} allowResult={allowResult} onChange={(v, typing) => onChange({ ...o, then: v }, typing)} />
          <span>{t('studio/logic/else')}</span>
          <ExprEditor value={o.else} expected={expected} info={info} allowResult={allowResult} onChange={(v, typing) => onChange({ ...o, else: v }, typing)} />
        </span>
      )}
      {kind === 'result' && (
        <>
          <input aria-label={t('studio/logic/aria/result_field')} value={String(o.result ?? '')} onChange={(e) => onChange({ ...o, result: e.target.value }, true)} />
          <label>
            <span>{t('studio/logic/result_default')}</span>
            <LiteralInput
              type={expected === 'enum' ? 'string' : expected}
              value={o.default}
              label={t('studio/logic/aria/result_default')}
              onChange={(v, typing) => onChange({ ...o, default: v }, typing)}
            />
          </label>
          {o.default !== undefined && (
            <button type="button" aria-label={t('studio/scene/remove')} onClick={() => onChange(Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'default')))}>
              ✕
            </button>
          )}
        </>
      )}
    </span>
  );
}

function EffectRow({ value, onChange, onRemove, allowResult }: { value: Json; onChange: Change<Json>; onRemove: () => void; allowResult: boolean }) {
  const t = useT();
  const { variables } = useEditor();
  const writable = variables.filter((v) => v.writable);
  const info = resolveVar(writable, String(value.variable ?? ''), literalType(value.value));
  const op = String(value.op ?? 'set');
  const ops = opsForType(info.type);
  return (
    <li className="lg-effect">
      <select aria-label={t('studio/logic/aria/effect_op')} value={op} onChange={(e) => onChange(reshapeEffect(value, { op: e.target.value }))}>
        {!ops.includes(op as (typeof EFFECT_OPS)[number]) && <option value={op}>{op}</option>}
        {ops.map((o) => (
          <option key={o} value={o}>
            {t(`studio/logic/effect/${o}`)}
          </option>
        ))}
      </select>
      <VarSelect vars={writable} value={String(value.variable ?? '')} label={t('studio/logic/aria/variable')} hint={literalType(value.value)} onChange={(v) => onChange(reshapeEffect(value, { variable: v }))} />
      {needsValue(op) && (
        <>
          <span>{t(op === 'set' ? 'studio/logic/to' : 'studio/logic/by')}</span>
          <ExprEditor value={value.value} expected={info.type} info={info} allowResult={allowResult} onChange={(v, typing) => onChange({ ...value, value: v }, typing)} />
        </>
      )}
      <IconButton label={t('studio/scene/remove')} icon="✕" onClick={onRemove} />
    </li>
  );
}

/** Lista de efeitos como frases ("Aumentar Dinheiro em 100"); a lista inteira é uma transação (Data Model §6.2). */
export function EffectsEditor({ value, onChange, allowResult = false }: { value: unknown; onChange: Change<Json[]>; allowResult?: boolean }) {
  const t = useT();
  const { variables } = useEditor();
  const items = Array.isArray(value) ? (value as Json[]) : [];
  return (
    <div className="lg-effects">
      <ul>
        {items.map((e, i) => (
          <EffectRow
            key={i}
            value={e}
            allowResult={allowResult}
            onChange={(n, typing) => onChange(items.map((x, j) => (j === i ? n : x)), typing)}
            onRemove={() => onChange(items.filter((_, j) => j !== i))}
          />
        ))}
      </ul>
      {/* Sem variável gravável não há efeito válido para criar (o schema exige `variable`), então o botão espera (#286). */}
      <button type="button" disabled={!variables.some((v) => v.writable)} title={variables.some((v) => v.writable) ? undefined : t('studio/logic/no_writable_variable')} onClick={() => onChange([...items, newEffect(variables)])}>
        {t('studio/logic/add_effect')}
      </button>
    </div>
  );
}
