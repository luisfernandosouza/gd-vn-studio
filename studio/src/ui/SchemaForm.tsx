import { useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { Notice } from './Notice';

/** Trecho de JSON Schema que o formulário entende (o que `params_schema`/`config_schema` usam no dia a dia). */
export interface FormSchema {
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  format?: string;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  required?: string[];
  properties?: Record<string, FormSchema>;
  [k: string]: unknown;
}

/** Como o chamador desenha os formatos `vn-*` (variável, asset, cena, personagem). Sem isso, vira campo de texto. */
export interface FormatSlot {
  /** Nome da propriedade no schema (a chave no objeto). */
  name: string;
  label: string;
  value: string;
  schema: FormSchema;
  onChange: (v: string) => void;
}
export type RenderFormat = (format: string, slot: FormatSlot) => ReactNode | null;

type Obj = Record<string, unknown>;

/** Número digitado: só grava quando vale para o schema; o resto fica no campo com o aviso (nunca vai para o documento). */
function NumberInput({ label, schema, value, onWrite }: { label: string; schema: FormSchema; value: unknown; onWrite: (v: number | undefined) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (typeof value === 'number' ? String(value) : '');
  const problem = (text: string): string | null => {
    const n = Number(text);
    if (!Number.isFinite(n)) return t('studio/form/not_a_number');
    if (schema.type === 'integer' && !Number.isInteger(n)) return t('studio/form/not_integer');
    if (schema.minimum !== undefined && n < schema.minimum) return t('studio/form/range', { min: schema.minimum, max: schema.maximum ?? '∞' });
    if (schema.maximum !== undefined && n > schema.maximum) return t('studio/form/range', { min: schema.minimum ?? '−∞', max: schema.maximum });
    return null;
  };
  const err = draft !== null && draft !== '' ? problem(draft) : null;
  return (
    <>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={err ? true : undefined}
        placeholder={schema.default !== undefined ? String(schema.default) : undefined}
        value={shown}
        onChange={(e) => {
          const text = e.target.value.trim();
          if (text === '') {
            setDraft(null);
            onWrite(undefined);
          } else if (problem(text) === null) {
            setDraft(null);
            onWrite(Number(text));
          } else setDraft(text);
        }}
        onBlur={() => setDraft(null)}
      />
      {err && <Notice tone="warning">{err}</Notice>}
    </>
  );
}

/** Valor sem campo próprio (lista, objeto): texto JSON, gravado só quando é JSON válido. */
function RawJson({ label, value, onWrite }: { label: string; value: unknown; onWrite: (v: unknown) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  return (
    <>
      <textarea
        aria-label={label}
        data-native-undo
        className="se-json"
        rows={2}
        aria-invalid={bad || undefined}
        value={draft ?? (value === undefined ? '' : JSON.stringify(value))}
        onChange={(e) => {
          setDraft(e.target.value);
          try {
            onWrite(e.target.value.trim() === '' ? undefined : JSON.parse(e.target.value));
            setBad(false);
          } catch {
            setBad(true);
          }
        }}
        onBlur={() => {
          setDraft(null);
          setBad(false);
        }}
      />
      {bad && <Notice tone="warning">{t('studio/form/json_invalid')}</Notice>}
    </>
  );
}

/**
 * Formulário gerado de um JSON Schema de objeto (`params_schema` de atividade, `config_schema` de plugin): um campo por
 * propriedade, com `title`/`description` como rótulo e dica, `enum` como lista, `minimum`/`maximum` validados e os
 * formatos `vn-*` entregues a `renderFormat`. Valor vazio tira a chave do objeto. Reutilizável fora do editor de cenas.
 */
export function SchemaForm({ schema, value, onChange, renderFormat }: { schema: FormSchema; value: unknown; onChange: (next: Obj | undefined, typing?: boolean) => void; renderFormat?: RenderFormat }) {
  const t = useT();
  const obj: Obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : {};
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const set = (key: string, v: unknown, typing = false): void => {
    const next: Obj = { ...obj };
    if (v === undefined || v === '') delete next[key];
    else next[key] = v;
    onChange(Object.keys(next).length === 0 ? undefined : next, typing);
  };
  return (
    <div className="se-schema-form">
      {Object.entries(props).map(([key, p]) => {
        const name = p.title || key;
        const label = required.has(key) ? `${name} *` : name;
        const cur = obj[key];
        const str = typeof cur === 'string' ? cur : '';
        let control: ReactNode;
        const custom = p.format && renderFormat ? renderFormat(p.format, { name: key, label, value: str, schema: p, onChange: (v) => set(key, v) }) : null;
        if (custom) control = custom;
        else if (Array.isArray(p.enum))
          control = (
            <select aria-label={label} value={cur !== undefined && p.enum.map(String).includes(String(cur)) ? String(cur) : ''} onChange={(e) => set(key, p.enum?.find((v) => String(v) === e.target.value) ?? e.target.value)}>
              <option value="">{p.default !== undefined ? t('studio/form/default_is', { value: String(p.default) }) : '—'}</option>
              {p.enum.map((v) => (
                <option key={String(v)} value={String(v)}>
                  {String(v)}
                </option>
              ))}
            </select>
          );
        else if (p.type === 'boolean')
          control = <input type="checkbox" aria-label={label} checked={typeof cur === 'boolean' ? cur : p.default === true} onChange={(e) => set(key, e.target.checked)} />;
        else if (p.type === 'integer' || p.type === 'number') control = <NumberInput label={label} schema={p} value={cur} onWrite={(v) => set(key, v)} />;
        else if (p.type === 'string' || p.type === undefined) control = <input aria-label={label} value={str} placeholder={typeof p.default === 'string' ? p.default : undefined} onChange={(e) => set(key, e.target.value, true)} />;
        else control = <RawJson label={label} value={cur} onWrite={(v) => set(key, v)} />;
        return (
          <div key={key} className="se-field se-schema-field">
            <span title={p.description}>{label}</span>
            {control}
            {p.description && <small className="se-hint">{p.description}</small>}
          </div>
        );
      })}
    </div>
  );
}
