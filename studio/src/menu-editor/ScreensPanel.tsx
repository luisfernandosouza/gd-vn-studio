import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { hasGallery } from '../gallery/model';
import { SelectField, TextField } from '../settings/fields';
import { ELEMENT_TYPES, SCREEN_KINDS, createScreen, validateScreenId, type ElementType, type Json, type ScreenKind } from './model';
import { SCREEN_TEMPLATES, templateById } from './templates';
import type { Run } from './use-doc';

/** Coluna da esquerda: as telas do projeto, a criação de uma nova e os elementos para adicionar à tela aberta. */
export function ScreensPanel({ doc, screens, screenId, run, onOpen, onAdd }: { doc: LogicalDocument; screens: Json[]; screenId: string | null; run: Run; onOpen: (id: string) => void; onAdd: ((type: ElementType) => void) | null }) {
  const t = useT();
  const [creating, setCreating] = useState(screens.length === 0);
  const [asked, setAsked] = useState(false);
  return (
    <aside className="me-side" aria-label={t('studio/menu/screens_list')}>
      <div className="me-side-head">
        <h3>{t('studio/menu/tab_screens')}</h3>
        <button type="button" aria-expanded={creating} onClick={() => (setCreating(!creating), setAsked(true))}>
          {t('studio/menu/new_screen')}
        </button>
      </div>
      {creating && (
        <NewScreen
          doc={doc}
          run={run}
          focus={asked}
          onCreated={(id) => {
            setCreating(false);
            onOpen(id);
          }}
        />
      )}
      <ul className="cm-list me-screens" aria-label={t('studio/menu/screens_list')}>
        {screens.map((s) => (
          <li key={String(s.id)}>
            <button type="button" aria-pressed={s.id === screenId} onClick={() => onOpen(String(s.id))}>
              {String(s.id)} <small>{t(`studio/menu/kind_${String(s.kind)}`)}</small>
            </button>
          </li>
        ))}
        {!screens.length && <li className="ps-desc">{t('studio/menu/no_screens')}</li>}
        {!hasGallery(doc) && <li className="ps-desc">{t('studio/menu/gallery_note')}</li>}
      </ul>
      {onAdd && (
        <section aria-label={t('studio/menu/element_lib')}>
          <h3>{t('studio/menu/element_lib')}</h3>
          <div className="me-library">
            {ELEMENT_TYPES.map((et) => (
              <button key={et} type="button" onClick={() => onAdd(et)}>
                {t(`studio/menu/el_${et}`)}
              </button>
            ))}
          </div>
          <small className="ps-desc">{t('studio/menu/element_enters')}</small>
        </section>
      )}
    </aside>
  );
}

function NewScreen({ doc, run, focus, onCreated }: { doc: LogicalDocument; run: Run; /** Aberto por um clique: já dá para digitar o nome. */ focus: boolean; onCreated: (id: string) => void }) {
  const t = useT();
  const [id, setId] = useState('');
  const [kind, setKind] = useState<ScreenKind>('custom');
  const [template, setTemplate] = useState('blank');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (focus) form.current?.querySelector('input')?.focus();
  }, [focus]);
  // o nome é conferido a cada letra: "Criar tela" liga assim que ele serve, sem precisar sair do campo
  const error = id ? validateScreenId(doc, id) : null;
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!id || error) return;
    if (run(createScreen, { id, kind, template: templateById(template)?.build() })) onCreated(id);
  };
  return (
    <form ref={form} className="ps-section me-new-screen" onSubmit={submit} aria-label={t('studio/menu/new_screen')}>
      <TextField label={t('studio/menu/screen_name')} value={id} onChange={setId} hint={error ? <span role="alert">{error}</span> : undefined} />
      <SelectField label={t('studio/menu/kind')} value={kind} options={SCREEN_KINDS.map((k) => ({ value: k, label: t(`studio/menu/kind_${k}`) }))} onChange={(v) => setKind(v as ScreenKind)} />
      <SelectField label={t('studio/menu/template')} value={template} hint={templateById(template)?.description} options={SCREEN_TEMPLATES.map((tpl) => ({ value: tpl.id, label: tpl.label }))} onChange={setTemplate} />
      <button type="submit" disabled={!id || !!error}>
        {t('studio/menu/create_screen')}
      </button>
    </form>
  );
}
