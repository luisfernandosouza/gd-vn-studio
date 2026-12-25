import '../settings/settings.css';
import './character-manager.css';
import { useId, useMemo, useState, useSyncExternalStore } from 'react';
import type { Command, DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { useT } from '../i18n';
import { useReveal } from '../navigation/reveal';
import { uuidv7 } from '../project-manager/ids';
import { AssetThumb } from '../media';
import { SelectField } from '../settings/fields';
import {
  blipAssets,
  characterReferences,
  characterVariables,
  charactersOf,
  createCharacter,
  deleteCharacter,
  keyFromName,
  keyInUse,
  removeExpression,
  setBlip,
  setCharacterField,
  setCharacterKey,
  setDefaultExpression,
  setExpression,
  setInitialValue,
  spriteAssets,
  validateExpressionId,
  validateKey,
  type CharacterRecord,
} from './model';

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

/** Campo de texto que só grava ao sair do campo ou com Enter (um passo de undo por edição). */
function DraftField({ label, value, hint, error, readOnly, placeholder, onCommit }: { label: string; value: string; hint?: string; error?: string | null; readOnly?: boolean; placeholder?: string; onCommit: (v: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <div className="ps-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={shown}
        readOnly={readOnly}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      {error && <small role="alert">{error}</small>}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export interface CharacterManagerProps {
  store?: DocumentStore;
  /** Personagem a abrir selecionado ("Ir até lá"). */
  initialCharacterId?: string;
}

export function CharacterManager({ store: given, initialCharacterId }: CharacterManagerProps) {
  const t = useT();
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const [selected, setSelected] = useState<string | null>(initialCharacterId ?? null);
  const [newName, setNewName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newExpr, setNewExpr] = useState('');
  const [newAsset, setNewAsset] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // "Ir até lá" (M6-03): erros que apontam para um personagem abrem o gerenciador nele.
  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(0);
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target?.kind === 'character') setSelected(target.characterId);
  }

  const characters = useMemo(() => (doc ? charactersOf(doc) : []), [doc]);
  if (!store || !doc) return null;

  const run = <A,>(command: Command<A>, args: A): boolean => {
    try {
      store.applyEdit(command.build(doc, args), { label: typeof command.label === 'function' ? command.label(args) : command.label, autoTest: true });
      setStatus(null);
      return true;
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  const takenKeys = characters.flatMap((c) => [c.key, ...(c.renamed_from ?? [])]);
  const proposedKey = keyFromName(newName || 'personagem', takenKeys);
  const keyShown = newKey ?? proposedKey;
  const keyError = newName.trim() ? validateKey(keyShown, doc) : null;

  const create = () => {
    const id = uuidv7();
    if (run(createCharacter, { name: newName, key: keyShown, id })) {
      setSelected(id);
      setNewName('');
      setNewKey(null);
    }
  };

  const current = selected ? (doc.characters[selected] as unknown as CharacterRecord | undefined) : undefined;
  const sprites = spriteAssets(doc);
  const vars = characterVariables(doc);

  return (
    <section className="character-manager" aria-labelledby="cm-title">
      <h2 id="cm-title">{t('studio/characters/title')}</h2>
      {status && <p role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}

      <div className="cm-body">
        <div>
          <ul className="cm-list" aria-label={t('studio/characters/list_label')}>
            {characters.map((c) => (
              <li key={c.id}>
                <button type="button" aria-pressed={c.id === selected} onClick={() => setSelected(c.id)}>
                  <span className="cm-swatch" style={{ background: c.color ?? 'transparent' }} aria-hidden="true" />
                  {c.name}
                </button>
              </li>
            ))}
            {!characters.length && <li className="ps-desc">{t('studio/characters/none')}</li>}
          </ul>

          <fieldset className="ps-section">
            <legend>{t('studio/characters/new_title')}</legend>
            <DraftField label={t('studio/characters/new_name')} value={newName} onCommit={setNewName} />
            <div className="ps-field">
              <label htmlFor="cm-new-key">{t('studio/characters/internal_name')}</label>
              <input id="cm-new-key" type="text" value={keyShown} aria-invalid={keyError ? true : undefined} onChange={(e) => setNewKey(e.target.value)} />
              <small>{t('studio/characters/key_hint', { key: keyShown })}</small>
              {keyError && <small role="alert">{keyError}</small>}
            </div>
            <button type="button" disabled={!newName.trim() || !!keyError} onClick={create}>
              {t('studio/characters/create')}
            </button>
          </fieldset>
        </div>

        {current && (
          <CharacterForm
            key={current.id}
            doc={doc}
            character={current}
            sprites={sprites}
            vars={vars}
            newExpr={newExpr}
            newAsset={newAsset}
            setNewExpr={setNewExpr}
            setNewAsset={setNewAsset}
            run={run}
            onDeleted={() => setSelected(null)}
          />
        )}
      </div>
    </section>
  );
}

function CharacterForm({ doc, character: c, sprites, vars, newExpr, newAsset, setNewExpr, setNewAsset, run, onDeleted }: {
  doc: LogicalDocument;
  character: CharacterRecord;
  sprites: string[];
  vars: ReturnType<typeof characterVariables>;
  newExpr: string;
  newAsset: string;
  setNewExpr: (v: string) => void;
  setNewAsset: (v: string) => void;
  run: <A>(command: Command<A>, args: A) => boolean;
  onDeleted: () => void;
}) {
  const t = useT();
  const expressions = Object.entries(c.expressions ?? {});
  const locked = keyInUse(doc, c.key);
  const exprError = newExpr ? validateExpressionId(newExpr, Object.keys(c.expressions ?? {})) : null;
  const assetChoice = newAsset || sprites[0] || '';
  const references = characterReferences(doc, c.id);
  const blip = c.voice?.blip ?? '';
  const blipAsset = blip ? (doc.assets as Record<string, { path: string; type: string }>)[blip] : undefined;

  return (
    <div className="cm-detail" role="group" aria-label={t('studio/characters/group_label', { name: c.name })}>
      <DraftField label={t('studio/characters/name')} value={c.name} onCommit={(v) => run(setCharacterField, { id: c.id, field: 'name', value: v })} />
      <DraftField
        label={t('studio/characters/internal_name')}
        value={c.key}
        readOnly={locked}
        hint={locked ? t('studio/characters/key_locked') : t('studio/characters/key_free')}
        onCommit={(v) => run(setCharacterKey, { id: c.id, key: v })}
      />
      <DraftField label={t('studio/characters/display_name')} value={c.display_name ?? ''} hint={t('studio/characters/display_hint')} onCommit={(v) => run(setCharacterField, { id: c.id, field: 'display_name', value: v || undefined })} />
      <div className="ps-field">
        <label htmlFor="cm-color">{t('studio/characters/color')}</label>
        <input id="cm-color" type="color" value={c.color ?? '#888888'} onChange={(e) => run(setCharacterField, { id: c.id, field: 'color', value: e.target.value })} />
      </div>

      <div className="cm-blip">
        <SelectField
          label={t('studio/characters/blip')}
          hint={t('studio/characters/blip_hint')}
          value={blip}
          options={[{ value: '', label: '—' }, ...[...new Set([...(blip ? [blip] : []), ...blipAssets(doc)])].map((s) => ({ value: s, label: s }))]}
          onChange={(asset) => run(setBlip, { id: c.id, asset })}
        />
        {blipAsset && <AssetThumb path={blipAsset.path} type={blipAsset.type} alt={blip} size={32} playable />}
      </div>

      <fieldset className="ps-section">
        <legend>{t('studio/characters/expressions')}</legend>
        {expressions.length === 0 && <p className="ps-desc">{t('studio/characters/no_expr')}</p>}
        <ul className="cm-expressions">
          {expressions.map(([name, asset]) => (
            <li key={name}>
              <strong>{name}</strong> <code>{asset}</code>
              {c.default_expression === name ? (
                <span className="cm-default"> {t('studio/characters/is_default')}</span>
              ) : (
                <button type="button" onClick={() => run(setDefaultExpression, { id: c.id, expression: name })}>
                  {t('studio/characters/make_default', { name })}
                </button>
              )}
              <button type="button" onClick={() => run(removeExpression, { id: c.id, expression: name })}>
                {t('studio/characters/remove', { name })}
              </button>
            </li>
          ))}
        </ul>
        <div className="cm-add-expr">
          <DraftField label={t('studio/characters/new_expr')} value={newExpr} error={exprError} placeholder="happy" onCommit={setNewExpr} />
          <SelectField label={t('studio/characters/sprite')} value={assetChoice} options={sprites.map((s) => ({ value: s, label: s }))} onChange={setNewAsset} />
          <button
            type="button"
            disabled={!newExpr || !!exprError || !assetChoice}
            onClick={() => {
              if (run(setExpression, { id: c.id, expression: newExpr, asset: assetChoice })) setNewExpr('');
            }}
          >
            {t('studio/characters/add_expr')}
          </button>
        </div>
        {!sprites.length && <small>{t('studio/characters/no_sprites')}</small>}
      </fieldset>

      {vars.length > 0 && (
        <fieldset className="ps-section">
          <legend>{t('studio/characters/initial_values')}</legend>
          {vars.map((v) => (
            <InitialValue key={v.key} variable={v} value={c.initial_values?.[v.key]} onChange={(value) => run(setInitialValue, { id: c.id, variable: v.key, value })} />
          ))}
        </fieldset>
      )}

      <button
        type="button"
        onClick={() => {
          if (run(deleteCharacter, { id: c.id })) onDeleted();
        }}
      >
        {t('studio/characters/delete')}
      </button>
      {references > 0 && <small>{t(references === 1 ? 'studio/characters/refs_one' : 'studio/characters/refs_many', { count: references })}</small>}
    </div>
  );
}

function InitialValue({ variable: v, value, onChange }: { variable: ReturnType<typeof characterVariables>[number]; value: string | number | boolean | undefined; onChange: (v: string | number | boolean | undefined) => void }) {
  const t = useT();
  const label = v.name?.trim() || v.key;
  const hint = t('studio/characters/project_default', { value: String(v.default ?? (v.type === 'boolean' ? false : v.type === 'string' ? '' : 0)) });
  if (v.type === 'boolean') {
    return (
      <SelectField
        label={label}
        hint={hint}
        value={value === undefined ? '' : String(value)}
        options={[{ value: '', label: t('studio/characters/default') }, { value: 'true', label: t('studio/characters/yes') }, { value: 'false', label: t('studio/characters/no') }]}
        onChange={(s) => onChange(s === '' ? undefined : s === 'true')}
      />
    );
  }
  if (v.type === 'integer' || v.type === 'number') {
    return (
      <DraftField
        label={label}
        hint={hint}
        value={value === undefined ? '' : String(value)}
        onCommit={(s) => {
          const n = Number(s);
          onChange(s.trim() === '' || Number.isNaN(n) ? undefined : v.type === 'integer' ? Math.trunc(n) : n);
        }}
      />
    );
  }
  if (v.type === 'string') return <DraftField label={label} hint={hint} value={value === undefined ? '' : String(value)} onCommit={(s) => onChange(s === '' ? undefined : s)} />;
  return null;
}
