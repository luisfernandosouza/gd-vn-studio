import '../settings/settings.css';
import './character-manager.css';
import { useId, useMemo, useState, useSyncExternalStore } from 'react';
import type { Command, DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { uuidv7 } from '../project-manager/ids';
import { SelectField } from '../settings/fields';
import {
  characterReferences,
  characterVariables,
  charactersOf,
  createCharacter,
  deleteCharacter,
  keyFromName,
  keyInUse,
  removeExpression,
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
      <h2 id="cm-title">Personagens</h2>
      {status && <p role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}

      <div className="cm-body">
        <div>
          <ul className="cm-list" aria-label="Lista de personagens">
            {characters.map((c) => (
              <li key={c.id}>
                <button type="button" aria-pressed={c.id === selected} onClick={() => setSelected(c.id)}>
                  <span className="cm-swatch" style={{ background: c.color ?? 'transparent' }} aria-hidden="true" />
                  {c.name}
                </button>
              </li>
            ))}
            {!characters.length && <li className="ps-desc">Nenhum personagem ainda.</li>}
          </ul>

          <fieldset className="ps-section">
            <legend>Novo personagem</legend>
            <DraftField label="Nome do personagem" value={newName} onCommit={setNewName} />
            <div className="ps-field">
              <label htmlFor="cm-new-key">Nome interno</label>
              <input id="cm-new-key" type="text" value={keyShown} aria-invalid={keyError ? true : undefined} onChange={(e) => setNewKey(e.target.value)} />
              <small>Usado em variáveis como character.{keyShown}.afeicao. Depois que for usado, não muda mais.</small>
              {keyError && <small role="alert">{keyError}</small>}
            </div>
            <button type="button" disabled={!newName.trim() || !!keyError} onClick={create}>
              Criar personagem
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
  const expressions = Object.entries(c.expressions ?? {});
  const locked = keyInUse(doc, c.key);
  const exprError = newExpr ? validateExpressionId(newExpr, Object.keys(c.expressions ?? {})) : null;
  const assetChoice = newAsset || sprites[0] || '';
  const references = characterReferences(doc, c.id);

  return (
    <div className="cm-detail" role="group" aria-label={`Personagem ${c.name}`}>
      <DraftField label="Nome" value={c.name} onCommit={(v) => run(setCharacterField, { id: c.id, field: 'name', value: v })} />
      <DraftField
        label="Nome interno"
        value={c.key}
        readOnly={locked}
        hint={locked ? 'Já usado em variáveis: fixo. Para trocar, use “Renomear em todo o projeto”.' : 'Ainda não usado: pode mudar.'}
        onCommit={(v) => run(setCharacterKey, { id: c.id, key: v })}
      />
      <DraftField label="Nome na caixa de diálogo" value={c.display_name ?? ''} hint="Só se for diferente do nome. Aceita {global.player_name}." onCommit={(v) => run(setCharacterField, { id: c.id, field: 'display_name', value: v || undefined })} />
      <div className="ps-field">
        <label htmlFor="cm-color">Cor</label>
        <input id="cm-color" type="color" value={c.color ?? '#888888'} onChange={(e) => run(setCharacterField, { id: c.id, field: 'color', value: e.target.value })} />
      </div>

      <fieldset className="ps-section">
        <legend>Expressões</legend>
        {expressions.length === 0 && <p className="ps-desc">Nenhuma expressão. Importe sprites no Asset Manager e adicione aqui.</p>}
        <ul className="cm-expressions">
          {expressions.map(([name, asset]) => (
            <li key={name}>
              <strong>{name}</strong> <code>{asset}</code>
              {c.default_expression === name ? (
                <span className="cm-default"> padrão</span>
              ) : (
                <button type="button" onClick={() => run(setDefaultExpression, { id: c.id, expression: name })}>
                  Tornar padrão: {name}
                </button>
              )}
              <button type="button" onClick={() => run(removeExpression, { id: c.id, expression: name })}>
                Remover {name}
              </button>
            </li>
          ))}
        </ul>
        <div className="cm-add-expr">
          <DraftField label="Nova expressão" value={newExpr} error={exprError} placeholder="happy" onCommit={setNewExpr} />
          <SelectField label="Sprite" value={assetChoice} options={sprites.map((s) => ({ value: s, label: s }))} onChange={setNewAsset} />
          <button
            type="button"
            disabled={!newExpr || !!exprError || !assetChoice}
            onClick={() => {
              if (run(setExpression, { id: c.id, expression: newExpr, asset: assetChoice })) setNewExpr('');
            }}
          >
            Adicionar expressão
          </button>
        </div>
        {!sprites.length && <small>Nenhum asset do tipo Sprite ainda.</small>}
      </fieldset>

      {vars.length > 0 && (
        <fieldset className="ps-section">
          <legend>Valores iniciais</legend>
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
        Excluir personagem
      </button>
      {references > 0 && <small>Aparece {references} {references === 1 ? 'vez' : 'vezes'} nas cenas: tire-o de lá para poder excluir.</small>}
    </div>
  );
}

function InitialValue({ variable: v, value, onChange }: { variable: ReturnType<typeof characterVariables>[number]; value: string | number | boolean | undefined; onChange: (v: string | number | boolean | undefined) => void }) {
  const label = v.name?.trim() || v.key;
  const hint = `Padrão do projeto: ${String(v.default ?? (v.type === 'boolean' ? false : v.type === 'string' ? '' : 0))}`;
  if (v.type === 'boolean') {
    return (
      <SelectField
        label={label}
        hint={hint}
        value={value === undefined ? '' : String(value)}
        options={[{ value: '', label: 'Padrão' }, { value: 'true', label: 'Sim' }, { value: 'false', label: 'Não' }]}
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
