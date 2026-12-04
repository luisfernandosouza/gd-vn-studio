import './variables.css';
import '../settings/settings.css';
import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { VNError, type DocumentStore, type LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useReveal, type RevealTarget } from '../navigation/reveal';
import { runCommand } from '../scene-editor/commands';
import { CheckField, LinesField, NumberField, SelectField, TextField } from '../settings/fields';
import {
  checkKey,
  createVariable,
  deleteVariable,
  describeUses,
  displayName,
  isDerived,
  listVariables,
  pluginAccess,
  renameVariable,
  suggestKey,
  updateVariable,
  usesOf,
  VARIABLE_TYPES,
  type PluginVariables,
  type Usage,
  type VariableEntry,
  type VariableScope,
  type VariableType,
} from './model';

type Json = Record<string, unknown>;
type T = ReturnType<typeof useT>;
type EditableScope = Exclude<VariableScope, 'plugin'>;
const EDITABLE_SCOPES: readonly EditableScope[] = ['global', 'character', 'chapter', 'scene'];
const SCOPE_ORDER: readonly VariableScope[] = ['global', 'character', 'chapter', 'scene', 'plugin'];

const initialValue = (type: VariableType, values: string[] = []): boolean | number | string => (type === 'boolean' ? false : type === 'integer' || type === 'number' ? 0 : type === 'enum' ? (values[0] ?? '') : '');

/** O ponto que "Ir até lá" mostra para cada tipo de uso (o editor dono observa `useReveal`). */
function targetOf(u: Usage): RevealTarget {
  switch (u.section) {
    case 'scenes':
      return { kind: 'scene', sceneId: u.entityId, ...(u.nodeId ? { nodeId: u.nodeId } : {}) };
    case 'chapters':
      return { kind: 'chapter', chapterId: u.entityId };
    case 'characters':
      return { kind: 'character', characterId: u.entityId };
    case 'ui':
      return { kind: 'ui', screenId: u.entityId };
    case 'sets':
      return { kind: 'set', setId: u.entityId };
    case 'variables':
      return { kind: 'variable' };
    case 'plugins':
      return { kind: 'plugin', pluginId: u.entityId };
    case 'locales':
      return { kind: 'locale', lang: u.entityId };
    default:
      return { kind: 'project' };
  }
}

function usageText(t: T, u: Usage): string {
  switch (u.section) {
    case 'scenes':
      return u.nodeNumber ? t('studio/vars/use/scene_step', { n: u.nodeNumber, title: u.entityTitle }) : t('studio/vars/use/scene', { title: u.entityTitle });
    case 'chapters':
      return t('studio/vars/use/chapter', { title: u.entityTitle });
    case 'characters':
      return t('studio/vars/use/character', { title: u.entityTitle });
    case 'ui':
      return t('studio/vars/use/ui', { title: u.entityTitle });
    case 'sets':
      return t('studio/vars/use/set', { title: u.entityTitle });
    case 'variables':
      return t('studio/vars/use/variables', { title: u.entityTitle });
    case 'plugins':
      return t('studio/vars/use/plugin', { title: u.entityTitle });
    case 'locales':
      return t('studio/vars/use/locale', { title: u.entityTitle });
    default:
      return t('studio/vars/use/project');
  }
}

const matches = (e: VariableEntry, key: string): boolean => e.rowId === key || e.key === key || e.refs.includes(key);

/**
 * Gerenciador de variáveis (M6-07; Data Model §4; Req §2 e §5): lista por escopo, cria, edita e apaga
 * variáveis, mostra onde cada uma é usada e faz "Renomear em todo o projeto". Tudo passa por comandos do
 * documento lógico (M6-02), então cada ação é um passo de undo.
 */
export function VariableManager({ store, plugins = [], initialKey }: { store: DocumentStore; plugins?: readonly PluginVariables[]; initialKey?: string }) {
  const t = useT();
  const doc = useStore(store, (s) => s.doc);
  const canUndo = useStore(store, (s) => s.undoStack.length > 0);
  const canRedo = useStore(store, (s) => s.redoStack.length > 0);
  const entries = useMemo(() => listVariables(doc, plugins), [doc, plugins]);
  const [chosen, setChosen] = useState<string | undefined>(() => (initialKey ? entries.find((e) => matches(e, initialKey))?.rowId : undefined));
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const selected = entries.find((e) => e.rowId === chosen) ?? null;

  const fail = (e: unknown): void => setError(e instanceof VNError || e instanceof Error ? e.message : String(e));
  const safe = (fn: () => void): boolean => {
    setError(null);
    try {
      fn();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };
  const scopeName = (s: VariableScope): string => t(`studio/vars/scope/${s}`);

  return (
    <section
      className="variable-manager"
      aria-label={t('studio/vars/title')}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      }}
    >
      <aside className="vm-list">
        <h2>{t('studio/vars/title')}</h2>
        <div className="vm-toolbar">
          <button type="button" onClick={() => { setCreating(true); setChosen(undefined); }}>
            {t('studio/vars/new')}
          </button>
          <button type="button" disabled={!canUndo} onClick={() => store.undo()}>
            {t('studio/scene/undo')}
          </button>
          <button type="button" disabled={!canRedo} onClick={() => store.redo()}>
            {t('studio/scene/redo')}
          </button>
        </div>
        {SCOPE_ORDER.map((scope) => {
          const items = entries.filter((e) => e.scope === scope);
          if (!items.length && scope === 'plugin') return null;
          return (
            <section key={scope} aria-label={scopeName(scope)}>
              <h3>{scopeName(scope)}</h3>
              {items.length === 0 ? (
                <p>{t('studio/vars/empty')}</p>
              ) : (
                <ul>
                  {items.map((e) => (
                    <li key={e.rowId}>
                      <button type="button" aria-current={e.rowId === chosen} onClick={() => { setChosen(e.rowId); setCreating(false); setError(null); }}>
                        <span>{displayName(e)}</span>
                        <span className="vm-key">{e.key}</span>
                        {e.ownerTitle && <span className="vm-badge">{e.ownerTitle}</span>}
                        {e.plugin && <span className="vm-badge">{t('studio/vars/badge/plugin', { plugin: e.plugin.name })}</span>}
                        {isDerived(e) && <span className="vm-badge">{t('studio/vars/badge/derived')}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </aside>
      <div className="vm-main">
        {error && <p role="alert">{error}</p>}
        {creating ? (
          <NewVariable
            doc={doc}
            t={t}
            onCancel={() => setCreating(false)}
            onCreate={(scope, ownerId, def) => {
              if (safe(() => runCommand(store, createVariable, { scope, ownerId, def }))) {
                setCreating(false);
                const row = scope === 'global' || scope === 'character' ? `${scope}/${String(def.key)}` : `${scope}/${ownerId}/${String(def.key)}`;
                setChosen(row);
              }
            }}
          />
        ) : selected ? (
          <Detail
            key={selected.rowId}
            store={store}
            doc={doc}
            entry={selected}
            t={t}
            safe={safe}
            onRenamed={(row) => setChosen(row)}
            onDeleted={() => setChosen(undefined)}
          />
        ) : (
          <p>{t('studio/vars/select_hint')}</p>
        )}
      </div>
    </section>
  );
}

// ---- criar -------------------------------------------------------------------------------------------

function NewVariable({ doc, t, onCreate, onCancel }: { doc: LogicalDocument; t: T; onCreate: (scope: EditableScope, ownerId: string | undefined, def: Json) => void; onCancel: () => void }) {
  const chapters = Object.values(doc.chapters) as Json[];
  const scenes = Object.values(doc.scenes) as Json[];
  const [scope, setScope] = useState<EditableScope>('global');
  const [owner, setOwner] = useState('');
  const [name, setName] = useState('');
  const [keyEdit, setKeyEdit] = useState<string | null>(null);
  const [type, setType] = useState<VariableType>('boolean');
  const [valuesText, setValuesText] = useState<string[]>([]);
  const owners = scope === 'chapter' ? chapters : scope === 'scene' ? scenes : [];
  const ownerId = scope === 'chapter' || scope === 'scene' ? owner || String(owners[0]?.id ?? '') : undefined;
  const key = keyEdit ?? suggestKey(doc, scope, ownerId, name);
  const probe = { scope, ownerId, key: '', rowId: '' };
  const problem = checkKey(doc, probe, key);
  const needsOwner = scope === 'chapter' || scope === 'scene';
  const valid = !problem && (!needsOwner || !!ownerId) && (type !== 'enum' || valuesText.length > 0);
  return (
    <form
      className="vm-new"
      aria-label={t('studio/vars/new')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const def: Json = { key, ...(name.trim() ? { name: name.trim() } : {}), type, default: initialValue(type, valuesText), ...(type === 'enum' ? { constraints: { values: valuesText } } : {}) };
        onCreate(scope, ownerId, def);
      }}
    >
      <h3>{t('studio/vars/new')}</h3>
      <SelectField label={t('studio/vars/f/scope')} value={scope} options={EDITABLE_SCOPES.map((s) => ({ value: s, label: t(`studio/vars/scope/${s}`) }))} onChange={(v) => { setScope(v as EditableScope); setOwner(''); setKeyEdit(null); }} />
      {needsOwner && (
        <SelectField
          label={scope === 'chapter' ? t('studio/vars/f/chapter') : t('studio/vars/f/scene')}
          value={ownerId ?? ''}
          options={owners.map((o) => ({ value: String(o.id), label: String(o.title ?? o.id) }))}
          onChange={(v) => { setOwner(v); setKeyEdit(null); }}
        />
      )}
      <TextField label={t('studio/vars/f/name')} value={name} onChange={setName} />
      <TextField label={t('studio/vars/f/key')} value={key} hint={problem ? t(`studio/vars/key/${problem}`) : t('studio/vars/f/key_hint')} onChange={setKeyEdit} />
      <SelectField label={t('studio/vars/f/type')} value={type} options={VARIABLE_TYPES.map((v) => ({ value: v, label: t(`studio/vars/type/${v}`) }))} onChange={(v) => setType(v as VariableType)} />
      {type === 'enum' && <LinesField label={t('studio/vars/f/values')} value={valuesText} onChange={setValuesText} />}
      <div className="vm-actions">
        <button type="submit" disabled={!valid}>
          {t('studio/vars/create')}
        </button>
        <button type="button" onClick={onCancel}>
          {t('studio/vars/cancel')}
        </button>
      </div>
    </form>
  );
}

// ---- detalhe -----------------------------------------------------------------------------------------

function Detail({ store, doc, entry, t, safe, onRenamed, onDeleted }: { store: DocumentStore; doc: LogicalDocument; entry: VariableEntry; t: T; safe: (fn: () => void) => boolean; onRenamed: (rowId: string) => void; onDeleted: () => void }) {
  const reveal = useReveal((s) => s.reveal);
  const def = entry.def;
  const type = def.type as VariableType;
  const constraints = (def.constraints ?? {}) as Json;
  const access = (def.access ?? {}) as Json;
  const hits = useMemo(() => usesOf(doc, entry), [doc, entry]);
  const uses = useMemo(() => describeUses(doc, hits), [doc, hits]);
  const grants = useMemo(() => pluginAccess(doc, entry), [doc, entry]);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const derived = isDerived(entry);
  const ro = entry.readOnly;

  const set = (patch: Json, coalesce?: string): void => {
    safe(() => runCommand(store, updateVariable, { rowId: entry.rowId, set: patch }, coalesce ? `${entry.rowId}/${coalesce}` : undefined));
  };
  const setConstraint = (field: string, value: unknown): void => {
    const next: Json = { ...constraints };
    if (value === undefined) delete next[field];
    else next[field] = value;
    set({ constraints: Object.keys(next).length ? next : undefined }, `constraints/${field}`);
  };
  const changeType = (next: VariableType): void => {
    const values = next === 'enum' ? ['option_1'] : undefined;
    set({ type: next, default: initialValue(next, values), constraints: values ? { values } : undefined });
  };
  const numeric = type === 'integer' || type === 'number';
  const persistenceOptions = (entry.scope === 'chapter' || entry.scope === 'scene' ? ['save', 'session'] : ['save', 'profile', 'session']).map((p) => ({ value: p, label: t(`studio/vars/persistence/${p}`) }));
  const released = Boolean(((doc.project.build as Json | undefined)?.signing as Json | undefined)?.save_key_id);

  return (
    <div className="vm-detail">
      <h3>{displayName(entry)}</h3>
      <p>
        <code className="vm-key">{entry.refs.length > 1 ? `character.*.${entry.key}` : (entry.refs[0] ?? entry.key)}</code>
      </p>
      {entry.plugin && <p className="vm-warn">{t('studio/vars/plugin_note', { plugin: entry.plugin.name })}</p>}
      {derived && <p>{t('studio/vars/derived_note')}</p>}
      {grants.map((g) => (
        <p key={g.pluginId}>
          <span className="vm-badge">{t(g.mode === 'write' ? 'studio/vars/badge/plugin_write' : 'studio/vars/badge/plugin_read', { plugin: g.pluginId })}</span>
        </p>
      ))}

      {!ro && (
        <>
          <TextField label={t('studio/vars/f/name')} value={String(def.name ?? '')} onChange={(v) => set({ name: v || undefined }, 'name')} />
          <TextField label={t('studio/vars/f/description')} value={String(def.description ?? '')} onChange={(v) => set({ description: v || undefined }, 'description')} />
          <SelectField
            label={t('studio/vars/f/type')}
            value={type}
            hint={hits.length ? t('studio/vars/type_locked') : undefined}
            options={VARIABLE_TYPES.map((v) => ({ value: v, label: t(`studio/vars/type/${v}`) }))}
            onChange={(v) => (hits.length || derived ? undefined : changeType(v as VariableType))}
          />
          {!derived && type === 'boolean' && <CheckField label={t('studio/vars/f/default')} checked={def.default === true} onChange={(v) => set({ default: v })} />}
          {!derived && numeric && <NumberField label={t('studio/vars/f/default')} value={typeof def.default === 'number' ? def.default : undefined} step={type === 'integer' ? 1 : undefined} onChange={(v) => set({ default: v }, 'default')} />}
          {!derived && type === 'string' && <TextField label={t('studio/vars/f/default')} value={String(def.default ?? '')} onChange={(v) => set({ default: v }, 'default')} />}
          {!derived && type === 'enum' && (
            <SelectField
              label={t('studio/vars/f/default')}
              value={String(def.default ?? '')}
              options={((constraints.values as string[] | undefined) ?? []).map((v) => ({ value: v, label: v }))}
              onChange={(v) => set({ default: v })}
            />
          )}
          {numeric && (
            <>
              <NumberField label={t('studio/vars/f/min')} value={typeof constraints.min === 'number' ? constraints.min : undefined} onChange={(v) => setConstraint('min', v)} />
              <NumberField label={t('studio/vars/f/max')} value={typeof constraints.max === 'number' ? constraints.max : undefined} onChange={(v) => setConstraint('max', v)} />
              <SelectField
                label={t('studio/vars/f/overflow')}
                value={String(constraints.on_overflow ?? 'clamp')}
                options={['clamp', 'reject'].map((o) => ({ value: o, label: t(`studio/vars/overflow/${o}`) }))}
                onChange={(v) => setConstraint('on_overflow', v === 'clamp' ? undefined : v)}
              />
            </>
          )}
          {type === 'string' && <NumberField label={t('studio/vars/f/max_length')} value={typeof constraints.max_length === 'number' ? constraints.max_length : undefined} onChange={(v) => setConstraint('max_length', v)} />}
          {type === 'enum' && (
            <LinesField
              label={t('studio/vars/f/values')}
              value={(constraints.values as string[] | undefined) ?? []}
              onChange={(values) => {
                const keep = values.includes(String(def.default)) ? def.default : values[0];
                set({ constraints: { ...constraints, values }, default: keep });
              }}
            />
          )}
          {!derived && <SelectField label={t('studio/vars/f/persistence')} value={String(def.persistence ?? 'save')} options={persistenceOptions} onChange={(v) => set({ persistence: v === 'save' ? undefined : v })} />}
          {(entry.scope === 'global' || entry.scope === 'character') && (
            <>
              <SelectField
                label={t('studio/vars/f/plugins_read')}
                value={String(access.plugins_read ?? 'none')}
                options={['none', 'granted', 'all'].map((o) => ({ value: o, label: t(`studio/vars/access/${o}`) }))}
                onChange={(v) => set({ access: { ...access, plugins_read: v } })}
              />
              <SelectField
                label={t('studio/vars/f/plugins_write')}
                value={String(access.plugins_write ?? 'none')}
                options={['none', 'granted'].map((o) => ({ value: o, label: t(`studio/vars/access/${o}`) }))}
                onChange={(v) => set({ access: { ...access, plugins_write: v } })}
              />
            </>
          )}
        </>
      )}

      <section className="vm-uses" aria-label={t('studio/vars/uses')}>
        <h4>{t('studio/vars/uses')}</h4>
        {uses.length === 0 ? (
          <p>{t('studio/vars/uses_none')}</p>
        ) : (
          <ul>
            {uses.map((u) => (
              <li key={`${u.section}/${u.entityId}/${u.nodeId ?? ''}`}>
                {usageText(t, u)}
                {u.count > 1 ? ` (${u.count})` : ''}{' '}
                <button type="button" onClick={() => reveal(targetOf(u))}>
                  {t('studio/validation/go')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!ro && !renaming && (
        <div className="vm-actions">
          <button type="button" onClick={() => setRenaming(true)}>
            {t('studio/vars/rename')}
          </button>
          {hits.length > 0 ? (
            <button type="button" disabled title={t('studio/vars/delete_blocked', { count: hits.length })}>
              {t('studio/vars/delete')}
            </button>
          ) : confirmDelete ? (
            <button
              type="button"
              onClick={() => {
                if (safe(() => runCommand(store, deleteVariable, { rowId: entry.rowId }))) onDeleted();
              }}
            >
              {t('studio/vars/delete_confirm', { name: displayName(entry) })}
            </button>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}>
              {t('studio/vars/delete')}
            </button>
          )}
        </div>
      )}
      {hits.length > 0 && !ro && <p>{t('studio/vars/delete_blocked', { count: hits.length })}</p>}
      {renaming && (
        <Rename
          doc={doc}
          entry={entry}
          count={hits.length}
          released={released}
          t={t}
          onCancel={() => setRenaming(false)}
          onRename={(newKey) => {
            if (safe(() => runCommand(store, renameVariable, { rowId: entry.rowId, newKey }))) {
              setRenaming(false);
              onRenamed(entry.rowId.slice(0, entry.rowId.length - entry.key.length) + newKey);
            }
          }}
        />
      )}
    </div>
  );
}

function Rename({ doc, entry, count, released, t, onRename, onCancel }: { doc: LogicalDocument; entry: VariableEntry; count: number; released: boolean; t: T; onRename: (key: string) => void; onCancel: () => void }) {
  const [key, setKey] = useState(entry.key);
  const problem = checkKey(doc, entry, key);
  return (
    <form
      className="vm-rename"
      aria-label={t('studio/vars/rename')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) onRename(key);
      }}
    >
      <h4>{t('studio/vars/rename')}</h4>
      <TextField label={t('studio/vars/rename/new_key')} value={key} hint={problem && problem !== 'same' ? t(`studio/vars/key/${problem}`) : undefined} onChange={setKey} />
      <p>{t('studio/vars/rename/preview', { count })}</p>
      {released && <p className="vm-warn">{t('studio/vars/rename/release_warning')}</p>}
      <div className="vm-actions">
        <button type="submit" disabled={problem !== null}>
          {t('studio/vars/rename/confirm')}
        </button>
        <button type="button" onClick={onCancel}>
          {t('studio/vars/cancel')}
        </button>
      </div>
    </form>
  );
}
