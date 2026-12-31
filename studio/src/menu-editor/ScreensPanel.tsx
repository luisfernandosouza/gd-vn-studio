import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LogicalDocument } from '../document';
import { useT } from '../i18n';
import { hasGallery } from '../gallery/model';
import { slugify, uniqueName } from '../project-manager/ids';
import { SelectField, TextField } from '../settings/fields';
import type { LayoutOptions } from './layout';
import { SCREEN_KINDS, createScreen, createSet, validateScreenId, type Json, type ScreenKind } from './model';
import { screenName, setName } from './names';
import { PRESET_IDS } from './preset-screens';
import { ScreenThumb } from './ScreenThumb';
import { AssetField } from './shared';
import { SCREEN_TEMPLATES, templateById } from './templates';
import type { Run } from './use-doc';
import type { CanvasMeasure } from './use-measure';

interface ListProps {
  doc: LogicalDocument;
  measure: CanvasMeasure;
  runtimeText?: LayoutOptions['runtimeText'];
  run: Run;
  onOpen: (id: string) => void;
}

/** Telas do projeto e as que vêm com o jogo, com miniatura. */
export function ScreensPanel({ doc, screens, preset, screenId, run, measure, runtimeText, onOpen }: ListProps & { screens: Json[]; /** Ids das telas que ainda são as do jogo. */ preset: ReadonlySet<string>; screenId: string | null }) {
  const t = useT();
  const [creating, setCreating] = useState(false);
  return (
    <section aria-label={t('studio/menu/screens_list')}>
      <button type="button" aria-expanded={creating} onClick={() => setCreating(!creating)}>
        {t('studio/menu/new_screen')}
      </button>
      {creating && (
        <NewScreen
          doc={doc}
          run={run}
          onCreated={(id) => {
            setCreating(false);
            onOpen(id);
          }}
        />
      )}
      <ul className="cm-list me-screens" aria-label={t('studio/menu/screens_list')}>
        {screens.map((s) => {
          const id = String(s.id);
          return (
            <li key={id}>
              <button type="button" aria-pressed={id === screenId} title={id} onClick={() => onOpen(id)}>
                <ScreenThumb doc={doc} screen={s} measure={measure} runtimeText={runtimeText} />
                <span className="me-screen-name">
                  {screenName(s, t)} {preset.has(id) && <small>{t('studio/menu/from_game')}</small>}
                </span>
              </button>
            </li>
          );
        })}
        {!hasGallery(doc) && <li className="ps-desc">{t('studio/menu/gallery_note')}</li>}
      </ul>
    </section>
  );
}

function NewScreen({ doc, run, onCreated }: { doc: LogicalDocument; run: Run; onCreated: (id: string) => void }) {
  const t = useT();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ScreenKind>('custom');
  const [template, setTemplate] = useState('blank');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector('input')?.focus(), []);
  // o nome técnico sai do nome que o autor escreve; ele aparece embaixo só para quem precisa dele
  const label = name.trim();
  // escolher um papel do jogo (Pausa, Salvar…) substitui a tela dele; o resto ganha um nome livre
  const id = !label ? '' : kind !== 'custom' && !doc.ui[kind] ? kind : uniqueName(slugify(label, 'tela'), [...Object.keys(doc.ui), ...PRESET_IDS]);
  const error = id ? validateScreenId(doc, id) : null;
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!id || error) return;
    if (run(createScreen, { id, kind, template: { ...templateById(template)?.build(), ...(label === id ? {} : { editor: { name: label.slice(0, 80) } }) } })) onCreated(id);
  };
  return (
    <form ref={form} className="ps-section me-new-screen" onSubmit={submit} aria-label={t('studio/menu/new_screen')}>
      <TextField label={t('studio/menu/screen_name')} value={name} onChange={setName} hint={error ? <span role="alert">{error}</span> : id ? t('studio/menu/file_name', { id }) : undefined} />
      <SelectField label={t('studio/menu/kind')} value={kind} options={SCREEN_KINDS.map((k) => ({ value: k, label: t(`studio/menu/kind_${k}`) }))} onChange={(v) => setKind(v as ScreenKind)} />
      <SelectField label={t('studio/menu/template')} value={template} hint={templateById(template)?.description} options={SCREEN_TEMPLATES.map((tpl) => ({ value: tpl.id, label: tpl.label }))} onChange={setTemplate} />
      <button type="submit" disabled={!id || !!error}>
        {t('studio/menu/create_screen')}
      </button>
    </form>
  );
}

/** Cenários do projeto, com miniatura. */
export function SetsPanel({ doc, sets, setId, run, measure, onOpen }: ListProps & { sets: Json[]; setId: string | null }) {
  const t = useT();
  const [creating, setCreating] = useState(sets.length === 0);
  const [name, setNewName] = useState('');
  const [asset, setAsset] = useState('');
  const label = name.trim();
  const id = label ? uniqueName(slugify(label, 'cenario'), Object.keys(doc.sets)) : '';
  const create = (e: FormEvent): void => {
    e.preventDefault();
    if (!id || !asset || !run(createSet, { id, firstLayer: { id: 'bg', asset }, name: label === id ? undefined : label.slice(0, 80) })) return;
    setCreating(false);
    setNewName('');
    setAsset('');
    onOpen(id);
  };
  return (
    <section aria-label={t('studio/menu/sets_list')}>
      <button type="button" aria-expanded={creating} onClick={() => setCreating(!creating)}>
        {t('studio/menu/new_set')}
      </button>
      {creating && (
        <form className="ps-section me-new-screen" onSubmit={create} aria-label={t('studio/menu/new_set')}>
          <TextField label={t('studio/menu/set_name')} value={name} onChange={setNewName} hint={id ? t('studio/menu/file_name', { id }) : undefined} />
          <AssetField doc={doc} label={t('studio/menu/set_first_img')} value={asset} kind="image" onChange={(v) => setAsset(v ?? '')} />
          <button type="submit" disabled={!id || !asset}>
            {t('studio/menu/create_set')}
          </button>
        </form>
      )}
      <ul className="cm-list me-screens" aria-label={t('studio/menu/sets_list')}>
        {sets.map((s) => (
          <li key={String(s.id)}>
            <button type="button" aria-pressed={s.id === setId} title={String(s.id)} onClick={() => onOpen(String(s.id))}>
              <SetThumb doc={doc} id={String(s.id)} measure={measure} />
              <span className="me-screen-name">{setName(s)}</span>
            </button>
          </li>
        ))}
        {!sets.length && <li className="ps-desc">{t('studio/menu/no_sets')}</li>}
      </ul>
    </section>
  );
}

const setScreens = new Map<string, Json>();
/** Tela vazia com o cenário no fundo; a mesma a cada desenho, para a miniatura não se refazer à toa. */
function SetThumb({ doc, id, measure }: { doc: LogicalDocument; id: string; measure: CanvasMeasure }) {
  let screen = setScreens.get(id);
  if (!screen) setScreens.set(id, (screen = { id, set: id, elements: [] }));
  return <ScreenThumb doc={doc} screen={screen} measure={measure} />;
}
