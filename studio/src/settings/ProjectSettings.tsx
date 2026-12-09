import './settings.css';
import type { Project } from '@vnstudio/plugin-schema';
import { produce, type Draft } from 'immer';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDocumentSession } from '../document/session';
import type { DocumentStore } from '../document/store';
import type { ProjectFs } from '../project-manager/fs';
import { uniqueName } from '../project-manager/ids';
import { UI_LOCALES, useI18n, useT } from '../i18n';
import { LOCALE_PATTERN, PRODUCT_LOCALES } from '../project-manager/layout';
import { useProjectSession } from '../project-manager/session';
import { markAssets, suggestGallery } from '../gallery/model';
import { dialogContrast, MIN_CONTRAST } from './contrast';
import { SaveKeySection } from '../export/SaveKeySection';
import { CheckField, LinesField, NumberField, Section, SelectField, TextField } from './fields';
import {
  fieldsToPayload,
  loadSettingsContext,
  PAYLOAD_TYPES,
  payloadToFields,
  prune,
  applyProjectSettings,
  validateSettings,
  type SettingsContext,
  type PayloadType,
} from './model';

const PLATFORMS = [
  ['windows', 'Windows'],
  ['linux', 'Linux'],
  ['macos', 'macOS'],
  ['web', 'Web'],
] as const;

const LOCALE_NAMES: Record<string, string> = Object.fromEntries(UI_LOCALES.map((l) => [l.code, l.name]));
const localeLabel = (l: string) => (LOCALE_NAMES[l] ? `${LOCALE_NAMES[l]} (${l})` : l);
const ratioText = (r: number) => r.toLocaleString(useI18n.getState().locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Configurações do projeto (M7-10): todas as opções de `project.json` sem editar JSON. Edita uma cópia;
 * "Salvar" confere os valores e grava de forma atômica.
 */
function useDocumentProject(store: DocumentStore | null): Project | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc.project as Project | undefined,
  );
}

export function ProjectSettings({ fs }: { fs: ProjectFs }) {
  const t = useT();
  const current = useProjectSession((s) => s.current);
  const setCurrent = useProjectSession((s) => s.setCurrent);
  const store = useDocumentSession((s) => s.store);
  // A fonte da verdade é o documento do projeto (M6-02); sem ele, vale o que o Project Manager abriu.
  const base = useDocumentProject(store) ?? current?.project;
  const [draft, setDraft] = useState<Project | null>(base ?? null);
  const lastBase = useRef(base);
  const [ctx, setCtx] = useState<SettingsContext | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [newLocale, setNewLocale] = useState('');

  useEffect(() => {
    if (!current) return;
    let alive = true;
    void loadSettingsContext(fs, current).then((c) => alive && setCtx(c));
    return () => {
      alive = false;
    };
    // só ao abrir: salvar não muda capítulos, assets nem cenas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fs, current?.root]);

  // Mudança vinda de fora (desfazer, refazer, plugin): sem edição pendente, a tela acompanha o documento.
  useEffect(() => {
    const previous = lastBase.current;
    lastBase.current = base;
    if (!base || base === previous) return;
    setDraft((d) => (d && previous && JSON.stringify(prune(d)) === JSON.stringify(prune(previous)) ? base : d));
  }, [base]);

  const issues = useMemo(() => (draft && ctx ? validateSettings(draft, ctx) : []), [draft, ctx]);
  const dirty = useMemo(() => !!draft && !!base && JSON.stringify(prune(draft)) !== JSON.stringify(prune(base)), [draft, base]);

  if (!current || !draft) return null;
  const edit = (fn: (d: Draft<Project>) => void) => {
    setStatus(null);
    setDraft((p) => (p ? produce(p, fn) : p));
  };

  const locales = draft.locales?.length ? draft.locales : [draft.default_locale];
  const localeChoices = [...new Set([...PRODUCT_LOCALES, ...locales])];
  const setLocales = (next: string[]) =>
    edit((d) => {
      d.locales = next;
    });
  const toggleLocale = (l: string, on: boolean) => setLocales(on ? [...locales, l] : locales.filter((x) => x !== l));
  const display = draft.settings?.display ?? {};
  const settings = draft.settings ?? {};
  const build = draft.build ?? {};
  const orderedChapters = ctx
    ? [...(draft.chapters ?? []).flatMap((id) => ctx.chapters.filter((c) => c.id === id)), ...ctx.chapters.filter((c) => !draft.chapters?.includes(c.id))]
    : [];
  const contrast = dialogContrast(ctx?.theme);
  const assetList = (ctx?.assets ?? []).filter((a) => ['image', 'background', 'sprite'].includes(a.type));

  const save = async () => {
    if (!store) {
      setStatus({ kind: 'error', text: t('studio/settings/loading') });
      return;
    }
    setSaving(true);
    try {
      const saved = await applyProjectSettings(store, draft);
      setCurrent({ ...current, project: saved });
      setDraft(saved);
      setStatus({ kind: 'ok', text: t('studio/settings/saved') });
    } catch (e) {
      setStatus({ kind: 'error', text: t('studio/settings/save_failed', { detail: e instanceof Error ? e.message : String(e) }) });
    } finally {
      setSaving(false);
    }
  };

  const setSetting = <K extends keyof NonNullable<Project['settings']>>(key: K, value: NonNullable<Project['settings']>[K] | undefined) =>
    edit((d) => {
      d.settings ??= {};
      if (value === undefined) delete d.settings[key];
      else d.settings[key] = value;
    });
  const setDisplay = <K extends keyof NonNullable<NonNullable<Project['settings']>['display']>>(key: K, value: NonNullable<NonNullable<Project['settings']>['display']>[K] | undefined) =>
    edit((d) => {
      d.settings ??= {};
      d.settings.display ??= {};
      if (value === undefined) delete d.settings.display[key];
      else d.settings.display[key] = value;
    });
  const setBuild = <K extends keyof NonNullable<Project['build']>>(key: K, value: NonNullable<Project['build']>[K] | undefined) =>
    edit((d) => {
      d.build ??= {};
      if (value === undefined) delete d.build[key];
      else d.build[key] = value;
    });
  const resolution = settings.resolution ?? [];
  const setResolutionPart = (i: 0 | 1, v: number | undefined) => {
    const next = [...resolution] as number[];
    next[i] = v ?? 0;
    setSetting('resolution', next.length === 2 && !next.every((n) => !n) ? ([next[0] ?? 0, next[1] ?? 0] as [number, number]) : undefined);
  };

  const assetField = (label: string, value: string | undefined, onChange: (v: string | undefined) => void) => (
    <TextField label={label} value={value} list="ps-assets" hint={t('studio/settings/asset_hint')} onChange={(v) => onChange(v.trim() || undefined)} />
  );

  return (
    <section className="project-settings" aria-labelledby="ps-title">
      <h2 id="ps-title">{t('studio/settings/title')}</h2>
      <datalist id="ps-assets">
        {assetList.map((a) => (
          <option key={a.id} value={a.id} />
        ))}
      </datalist>

      <Section title={t('studio/settings/sec_game')}>
        <TextField label={t('studio/settings/game_title')} value={draft.title} onChange={(v) => edit((d) => void (d.title = v))} />
        <TextField label={t('studio/settings/project_id')} value={draft.id} hint={t('studio/settings/project_id_hint')} onChange={() => {}} />
        <TextField label={t('studio/settings/game_version')} value={draft.version} placeholder="0.1.0" hint={t('studio/settings/version_hint')} onChange={(v) => edit((d) => void (d.version = v.trim() || undefined))} />
        <LinesField label={t('studio/settings/authors')} value={draft.authors ?? []} onChange={(v) => edit((d) => void (d.authors = v))} />
      </Section>

      <Section title={t('studio/settings/sec_locales')} description={t('studio/settings/sec_locales_d')}>
        <SelectField
          label={t('studio/settings/source_locale')}
          value={draft.default_locale}
          options={localeChoices.map((l) => ({ value: l, label: localeLabel(l) }))}
          onChange={(v) =>
            edit((d) => {
              d.default_locale = v;
              if (d.locales?.length && !d.locales.includes(v)) d.locales.unshift(v);
            })
          }
        />
        <div role="group" aria-label={t('studio/settings/game_locales')} className="ps-checks">
          {localeChoices.map((l) => (
            <CheckField key={l} label={localeLabel(l)} checked={locales.includes(l)} onChange={(on) => (l === draft.default_locale ? undefined : toggleLocale(l, on))} hint={l === draft.default_locale ? t('studio/settings/source_tag') : undefined} />
          ))}
        </div>
        <div className="ps-inline">
          <TextField label={t('studio/settings/other_locale')} value={newLocale} placeholder="ko, pt-PT…" onChange={setNewLocale} />
          <button
            type="button"
            disabled={!LOCALE_PATTERN.test(newLocale.trim()) || locales.includes(newLocale.trim())}
            onClick={() => {
              setLocales([...locales, newLocale.trim()]);
              setNewLocale('');
            }}
          >
            {t('studio/settings/add_locale')}
          </button>
        </div>
      </Section>

      <Section title={t('studio/settings/sec_display')} description={t('studio/settings/sec_display_d')}>
        <div className="ps-inline">
          <NumberField label={t('studio/settings/base_w')} min={1} value={resolution[0] || undefined} onChange={(v) => setResolutionPart(0, v)} />
          <NumberField label={t('studio/settings/base_h')} min={1} value={resolution[1] || undefined} onChange={(v) => setResolutionPart(1, v)} />
        </div>
        <div role="group" aria-label={t('studio/settings/window_sizes_aria')} className="ps-list">
          <p>{t('studio/settings/window_sizes')} {display.resolutions ? '' : t('studio/settings/window_sizes_default')}</p>
          {(display.resolutions ?? []).map((r, i) => (
            <div className="ps-inline" key={i}>
              <NumberField label={t('studio/settings/width_n', { n: i + 1 })} min={1} value={r[0]} onChange={(v) => setDisplay('resolutions', display.resolutions?.map((x, j) => (j === i ? [v ?? 0, x[1] ?? 0] : x)))} />
              <NumberField label={t('studio/settings/height_n', { n: i + 1 })} min={1} value={r[1]} onChange={(v) => setDisplay('resolutions', display.resolutions?.map((x, j) => (j === i ? [x[0] ?? 0, v ?? 0] : x)))} />
              <button type="button" onClick={() => setDisplay('resolutions', display.resolutions?.filter((_, j) => j !== i))}>
                {t('studio/settings/remove_size_n', { n: i + 1 })}
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setDisplay('resolutions', [...(display.resolutions ?? []), [1280, 720]])}>
            {t('studio/settings/add_size')}
          </button>
        </div>
        <SelectField
          label={t('studio/settings/display_mode')}
          value={display.display_mode ?? 'windowed'}
          options={[
            { value: 'windowed', label: t('studio/settings/mode_windowed') },
            { value: 'fullscreen', label: t('studio/settings/mode_fullscreen') },
            { value: 'borderless', label: t('studio/settings/mode_borderless') },
          ]}
          onChange={(v) => setDisplay('display_mode', v as 'windowed')}
        />
        <CheckField label={t('studio/settings/vsync')} checked={display.vsync ?? true} onChange={(v) => setDisplay('vsync', v)} />
        <NumberField label={t('studio/settings/fps_vn')} min={0} max={360} value={display.fps_limit_vn} hint={t('studio/settings/fps_vn_hint')} onChange={(v) => setDisplay('fps_limit_vn', v)} />
        <NumberField label={t('studio/settings/fps_act')} min={0} max={360} value={display.fps_limit_activity} hint={t('studio/settings/fps_act_hint')} onChange={(v) => setDisplay('fps_limit_activity', v)} />
      </Section>

      <Section title={t('studio/settings/sec_text')}>
        <NumberField label={t('studio/settings/text_speed')} min={0} value={settings.text_speed} hint={t('studio/settings/text_speed_hint')} onChange={(v) => setSetting('text_speed', v)} />
        <NumberField label={t('studio/settings/auto_delay')} min={0} step={0.1} value={settings.auto_delay} hint={t('studio/settings/auto_delay_hint')} onChange={(v) => setSetting('auto_delay', v)} />
        <SelectField
          label={t('studio/settings/autosave')}
          value={settings.autosave ?? ''}
          options={[
            { value: '', label: t('studio/settings/autosave_default') },
            { value: 'off', label: t('studio/settings/autosave_off') },
            { value: 'scene_start', label: t('studio/settings/autosave_scene') },
            { value: 'selection_point', label: t('studio/settings/autosave_selection') },
          ]}
          onChange={(v) => setSetting('autosave', (v || undefined) as 'off' | undefined)}
        />
        <NumberField label={t('studio/settings/activity_timeout')} min={1} value={settings.activity_timeout_seconds} hint={t('studio/settings/activity_timeout_hint')} onChange={(v) => setSetting('activity_timeout_seconds', v)} />
        <CheckField
          label={t('studio/settings/rng')}
          checked={settings.reproducible_rng ?? false}
          hint={t('studio/settings/rng_hint')}
          onChange={(v) => setSetting('reproducible_rng', v || undefined)}
        />
        <div role="group" aria-label={t('studio/settings/numfmt_aria')} className="ps-list">
          <p>{t('studio/settings/numfmt')}</p>
          {Object.entries(settings.number_formats ?? {}).map(([loc, f]) => {
            const update = (patch: Partial<typeof f>) => setSetting('number_formats', { ...settings.number_formats, [loc]: { ...f, ...patch } });
            return (
              <div className="ps-inline" key={loc}>
                <strong>{loc}</strong>
                <TextField label={t('studio/settings/decimal_sep', { loc: loc })} value={f.decimal} onChange={(v) => update({ decimal: v })} />
                <TextField label={t('studio/settings/group_sep', { loc: loc })} value={f.group} hint={t('studio/settings/group_sep_hint')} onChange={(v) => update({ group: v })} />
                <NumberField label={t('studio/settings/min_grouping', { loc: loc })} min={4} max={9} value={f.min_grouping} onChange={(v) => update({ min_grouping: v })} />
                <button
                  type="button"
                  onClick={() => {
                    const rest = { ...settings.number_formats };
                    delete rest[loc];
                    setSetting('number_formats', rest);
                  }}
                >
                  {t('studio/settings/remove_numfmt', { loc: loc })}
                </button>
              </div>
            );
          })}
          {locales.filter((l) => !settings.number_formats?.[l]).map((l) => (
            <button key={l} type="button" onClick={() => setSetting('number_formats', { ...settings.number_formats, [l]: { decimal: ',', group: '.' } })}>
              {t('studio/settings/set_numfmt', { loc: l })}
            </button>
          ))}
        </div>
      </Section>

      <Section title={t('studio/settings/sec_chapters')}>
        <SelectField
          label={t('studio/settings/start_chapter')}
          value={draft.start_chapter}
          options={ctx?.chapters.length ? ctx.chapters.map((c) => ({ value: c.id, label: c.title })) : [{ value: draft.start_chapter, label: draft.start_chapter }]}
          onChange={(v) => edit((d) => void (d.start_chapter = v))}
        />
        <div role="group" aria-label={t('studio/settings/chapter_order_aria')} className="ps-list">
          <p>{t('studio/settings/chapter_order')}</p>
          <ol>
            {orderedChapters.map((c, i) => {
              const move = (by: -1 | 1) => {
                const ids = orderedChapters.map((x) => x.id);
                const [item] = ids.splice(i, 1);
                ids.splice(i + by, 0, item as string);
                edit((d) => void (d.chapters = ids));
              };
              return (
                <li key={c.id}>
                  {c.title}{' '}
                  <button type="button" disabled={i === 0} onClick={() => move(-1)} aria-label={t('studio/settings/up_chapter', { title: c.title })}>
                    ↑
                  </button>
                  <button type="button" disabled={i === orderedChapters.length - 1} onClick={() => move(1)} aria-label={t('studio/settings/down_chapter', { title: c.title })}>
                    ↓
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <SelectField
          label={t('studio/settings/tie_breaker')}
          value={draft.scheduler?.tie_breaker ?? 'deterministic'}
          hint={t('studio/settings/tie_breaker_hint')}
          options={[
            { value: 'deterministic', label: t('studio/settings/tie_det') },
            { value: 'weighted_random', label: t('studio/settings/tie_weighted') },
          ]}
          onChange={(v) =>
            edit((d) => {
              d.scheduler ??= {};
              d.scheduler.tie_breaker = v as 'deterministic';
            })
          }
        />
        <CheckField
          label={t('studio/settings/global_scenes')}
          checked={draft.scheduler?.include_global_scenes ?? true}
          onChange={(v) =>
            edit((d) => {
              d.scheduler ??= {};
              d.scheduler.include_global_scenes = v;
            })
          }
        />
        <div role="group" aria-label={t('studio/settings/groups_aria')} className="ps-list">
          <p>{t('studio/settings/groups')}</p>
          {(draft.exclusive_groups ?? []).map((g, i) => (
            <div className="ps-inline" key={i}>
              <TextField label={t('studio/settings/group_id', { n: i + 1 })} value={g.id} onChange={(v) => edit((d) => void (d.exclusive_groups![i]!.id = v))} />
              <TextField label={t('studio/settings/group_desc', { n: i + 1 })} value={g.description} onChange={(v) => edit((d) => void (d.exclusive_groups![i]!.description = v))} />
              <NumberField label={t('studio/settings/group_max', { n: i + 1 })} min={1} value={g.max_plays} hint={t('studio/settings/blank_one')} onChange={(v) => edit((d) => void (d.exclusive_groups![i]!.max_plays = v))} />
              <button type="button" onClick={() => edit((d) => void d.exclusive_groups!.splice(i, 1))}>
                {t('studio/settings/remove_group', { n: i + 1 })}
              </button>
            </div>
          ))}
          <button type="button" onClick={() => edit((d) => void (d.exclusive_groups = [...(d.exclusive_groups ?? []), { id: uniqueName('grupo', (d.exclusive_groups ?? []).map((g) => g.id)) }]))}>
            {t('studio/settings/add_group')}
          </button>
        </div>
      </Section>

      <Section title={t('studio/settings/sec_endings')} description={t('studio/settings/sec_endings_d')}>
        {(draft.endings ?? []).map((e, i) => {
          const used = ctx?.endingUsage[e.id]?.length ?? 0;
          return (
            <div className="ps-ending" key={i} role="group" aria-label={t('studio/settings/ending_aria', { n: i + 1 })}>
              <TextField label={t('studio/settings/ending_title', { n: i + 1 })} value={e.title} onChange={(v) => edit((d) => void (d.endings![i]!.title = v))} />
              <TextField label={t('studio/settings/ending_id', { n: i + 1 })} value={e.id} hint={used ? t('studio/settings/ending_used', { count: used }) : undefined} onChange={(v) => edit((d) => void (d.endings![i]!.id = v))} />
              <TextField label={t('studio/settings/ending_desc', { n: i + 1 })} value={e.description} onChange={(v) => edit((d) => void (d.endings![i]!.description = v))} />
              {assetField(t('studio/settings/ending_image', { n: i + 1 }), e.image, (v) => edit((d) => void (d.endings![i]!.image = v)))}
              <NumberField label={t('studio/settings/ending_order', { n: i + 1 })} value={e.order} onChange={(v) => edit((d) => void (d.endings![i]!.order = v))} />
              <button type="button" onClick={() => edit((d) => void d.endings!.splice(i, 1))}>
                {t('studio/settings/remove_ending', { n: i + 1 })}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() =>
            edit((d) => {
              const id = uniqueName('final', (d.endings ?? []).map((x) => x.id));
              d.endings = [...(d.endings ?? []), { id, title: t('studio/settings/new_ending') }];
            })
          }
        >
          {t('studio/settings/add_ending')}
        </button>
      </Section>

      <Section title={t('studio/settings/sec_stream')} description={t('studio/settings/sec_stream_d')}>
        <CheckField label={t('studio/settings/stream_default')} checked={draft.content_filter?.default ?? false} onChange={(v) => edit((d) => void ((d.content_filter ??= {}).default = v || undefined))} />
        <CheckField
          label={t('studio/settings/stream_ask')}
          checked={draft.content_filter?.ask_on_first_launch ?? false}
          hint={t('studio/settings/stream_ask_hint')}
          onChange={(v) => edit((d) => void ((d.content_filter ??= {}).ask_on_first_launch = v || undefined))}
        />
        {assetField(t('studio/settings/stream_placeholder'), draft.content_filter?.placeholder, (v) => edit((d) => void ((d.content_filter ??= {}).placeholder = v)))}
      </Section>

      <Section title={t('studio/settings/sec_gallery')}>
        <CheckField
          label={t('studio/settings/has_gallery')}
          checked={!!draft.gallery}
          hint={t('studio/settings/has_gallery_hint')}
          onChange={(on) => edit((d) => void (d.gallery = on ? { sections: ['endings', 'images', 'music'] } : undefined))}
        />
        {draft.gallery && (
          <div role="group" aria-label={t('studio/settings/gallery_sections')} className="ps-checks">
            {(
              [
                'endings',
                'images',
                'music',
              ] as const
            ).map((key) => (
              <CheckField
                key={key}
                label={t(key === 'endings' ? 'studio/settings/sec_endings_short' : `studio/settings/sec_${key}`)}
                checked={draft.gallery!.sections.includes(key)}
                onChange={(on) => edit((d) => void (d.gallery!.sections = (['endings', 'images', 'music'] as const).filter((k) => (k === key ? on : d.gallery!.sections.includes(k))) as NonNullable<typeof d.gallery>['sections']))}
              />
            ))}
          </div>
        )}
        {draft.gallery && store && <GallerySuggestions store={store} sections={draft.gallery.sections} />}
      </Section>

      <Section title={t('studio/settings/sec_events')} description={t('studio/settings/sec_events_d')}>
        {(draft.events ?? []).map((ev, i) => {
          const fields = payloadToFields(ev.payload);
          const setFields = (next: NonNullable<typeof fields>) => edit((d) => void (d.events![i]!.payload = fieldsToPayload(next)));
          return (
            <div className="ps-ending" key={i} role="group" aria-label={t('studio/settings/event_aria', { n: i + 1 })}>
              <TextField label={t('studio/settings/event_name', { n: i + 1 })} value={ev.name} placeholder="story.met_master" onChange={(v) => edit((d) => void (d.events![i]!.name = v))} />
              <TextField label={t('studio/settings/event_desc', { n: i + 1 })} value={ev.description} onChange={(v) => edit((d) => void (d.events![i]!.description = v))} />
              {fields === null ? (
                <p className="ps-desc">{t('studio/settings/event_advanced')}</p>
              ) : (
                <>
                  {fields.map((f, j) => (
                    <div className="ps-inline" key={j}>
                      <TextField label={t('studio/settings/field_n', { j: j + 1, i: i + 1 })} value={f.name} onChange={(v) => setFields(fields.map((x, k) => (k === j ? { ...x, name: v } : x)))} />
                      <SelectField
                        label={t('studio/settings/field_type_n', { j: j + 1, i: i + 1 })}
                        value={f.type}
                        options={PAYLOAD_TYPES.map((pt) => ({ value: pt, label: t(`studio/settings/pt_${pt}`) }))}
                        onChange={(v) => setFields(fields.map((x, k) => (k === j ? { ...x, type: v as PayloadType } : x)))}
                      />
                      <CheckField label={t('studio/settings/required_n', { j: j + 1 })} checked={f.required} onChange={(v) => setFields(fields.map((x, k) => (k === j ? { ...x, required: v } : x)))} />
                      <button type="button" onClick={() => setFields(fields.filter((_, k) => k !== j))}>
                        {t('studio/settings/remove_field', { j: j + 1 })}
                      </button>
                    </div>
                  ))}
                  <button type="button" onClick={() => setFields([...fields, { name: uniqueName('campo', fields.map((f) => f.name)), type: 'string', required: false }])}>
                    {t('studio/settings/add_field', { i: i + 1 })}
                  </button>
                </>
              )}
              <button type="button" onClick={() => edit((d) => void d.events!.splice(i, 1))}>
                {t('studio/settings/remove_event', { n: i + 1 })}
              </button>
            </div>
          );
        })}
        <button type="button" onClick={() => edit((d) => void (d.events = [...(d.events ?? []), { name: uniqueName('story.evento', (d.events ?? []).map((e) => e.name)) }]))}>
          {t('studio/settings/add_event')}
        </button>
      </Section>

      <Section title={t('studio/settings/sec_export')}>
        <TextField label={t('studio/settings/exe_name')} value={build.executable_name} hint={t('studio/settings/exe_hint')} onChange={(v) => setBuild('executable_name', v || undefined)} />
        <TextField label={t('studio/settings/company')} value={build.company} onChange={(v) => setBuild('company', v || undefined)} />
        {assetField(t('studio/settings/exe_icon'), build.icon, (v) => setBuild('icon', v))}
        {assetField(t('studio/settings/splash'), build.splash, (v) => setBuild('splash', v))}
        <div role="group" aria-label={t('studio/settings/platforms')} className="ps-checks">
          {PLATFORMS.map(([key, label]) => (
            <CheckField key={key} label={label} checked={build.platforms?.includes(key) ?? false} onChange={(on) => setBuild('platforms', PLATFORMS.map(([k]) => k).filter((k) => (k === key ? on : build.platforms?.includes(k))) as typeof build.platforms)} />
          ))}
        </div>
        <CheckField
          label={t('studio/settings/all_locales')}
          checked={!build.locales}
          onChange={(all) => setBuild('locales', all ? undefined : (locales as [string, ...string[]]))}
        />
        {build.locales && (
          <div role="group" aria-label={t('studio/settings/build_locales')} className="ps-checks">
            {locales.map((l) => (
              <CheckField
                key={l}
                label={localeLabel(l)}
                checked={build.locales!.includes(l)}
                onChange={(on) => setBuild('locales', locales.filter((x) => (x === l ? on : build.locales!.includes(x))) as [string, ...string[]])}
              />
            ))}
          </div>
        )}
        <SelectField
          label={t('studio/settings/textures')}
          value={build.textures ?? 'lossless'}
          options={[
            { value: 'lossless', label: t('studio/settings/tex_lossless') },
            { value: 'lossy', label: t('studio/settings/tex_lossy') },
          ]}
          onChange={(v) => setBuild('textures', v === 'lossless' ? undefined : (v as 'lossy'))}
        />
        <SelectField
          label={t('studio/settings/edition')}
          value={build.edition ?? 'standard'}
          hint={t('studio/settings/edition_hint')}
          options={[
            { value: 'standard', label: t('studio/settings/ed_standard') },
            { value: 'censored', label: t('studio/settings/ed_censored') },
          ]}
          onChange={(v) => setBuild('edition', v === 'standard' ? undefined : (v as 'censored'))}
        />
        <CheckField label={t('studio/settings/allow_urls')} checked={build.allow_urls ?? true} hint={t('studio/settings/allow_urls_hint')} onChange={(v) => setBuild('allow_urls', v ? undefined : false)} />
        <CheckField
          label={t('studio/settings/encrypt_pck')}
          checked={build.protection?.encrypt_pck ?? false}
          onChange={(v) => edit((d) => void (((d.build ??= {}).protection ??= {}).encrypt_pck = v || undefined))}
        />
        <SelectField
          label={t('studio/settings/tamper')}
          value={build.protection?.save_tamper ?? 'flag'}
          options={[
            { value: 'ignore', label: t('studio/settings/tamper_ignore') },
            { value: 'flag', label: t('studio/settings/tamper_flag') },
            { value: 'reject', label: t('studio/settings/tamper_reject') },
          ]}
          onChange={(v) => edit((d) => void (((d.build ??= {}).protection ??= {}).save_tamper = v === 'flag' ? undefined : (v as 'ignore')))}
        />
        <TextField label={t('studio/settings/sign_windows')} value={build.signing?.windows} hint={t('studio/settings/sign_windows_hint')} onChange={(v) => edit((d) => void (((d.build ??= {}).signing ??= {}).windows = v || undefined))} />
        <TextField label={t('studio/settings/sign_macos')} value={build.signing?.macos} onChange={(v) => edit((d) => void (((d.build ??= {}).signing ??= {}).macos = v || undefined))} />
        {build.protection?.save_key_id && <p className="ps-desc">{t('studio/settings/key_fingerprint', { id: build.protection.save_key_id })}</p>}
      </Section>

      <Section title={t('studio/settings/sec_runtime')}>
        <TextField label={t('studio/settings/runtime_min')} value={draft.runtime?.min_version} onChange={(v) => edit((d) => void ((d.runtime ??= {}).min_version = v.trim() || undefined))} />
        <TextField label={t('studio/settings/godot_range')} value={draft.runtime?.godot} hint={t('studio/settings/godot_range_hint')} onChange={(v) => edit((d) => void ((d.runtime ??= {}).godot = v.trim() || undefined))} />
        <TextField label={t('studio/settings/theme_file')} value={draft.theme} placeholder="theme.json" hint={t('studio/settings/theme_file_hint')} onChange={(v) => edit((d) => void (d.theme = v.trim() || undefined))} />
      </Section>

      <Section title={t('studio/settings/sec_a11y')} description={t('studio/settings/sec_a11y_d')}>
        {contrast ? (
          contrast.ok ? (
            <p role="status" className="ps-ok">
              {t('studio/settings/contrast_ok', { text: contrast.text, panel: contrast.panel, ratio: ratioText(contrast.ratio), min: ratioText(MIN_CONTRAST) })}
            </p>
          ) : (
            <p role="alert" className="ps-warn">
              {t('studio/settings/contrast_low', { text: contrast.text, panel: contrast.panel, ratio: ratioText(contrast.ratio), min: ratioText(MIN_CONTRAST) })}
            </p>
          )
        ) : (
          <p role="status">{t('studio/settings/contrast_unknown')}</p>
        )}
        <p className="ps-desc">{t('studio/settings/contrast_note')}</p>
      </Section>

      <SaveKeySection />

      <div className="ps-actions" role="group" aria-label={t('studio/settings/save_aria')}>
        {issues.length > 0 && (
          <ul role="alert" className="ps-issues">
            {issues.map((i, k) => (
              <li key={k}>
                <strong>{i.field}:</strong> {i.message}
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={() => void save()} disabled={!dirty || issues.length > 0 || saving || !ctx}>
          {t('studio/settings/save_btn')}
        </button>
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => {
            setDraft(base ?? current.project);
            setStatus(null);
          }}
        >
          {t('studio/settings/discard')}
        </button>
        {dirty && <span>{t('studio/settings/unsaved')}</span>}
        {status && <p role={status.kind === 'error' ? 'alert' : 'status'}>{status.text}</p>}
      </div>
    </section>
  );
}

/**
 * Ao ligar a galeria, o Studio sugere (sem marcar sozinho) os cenários mostrados nas cenas que terminam
 * com um final e as músicas já usadas nas cenas (Req §11.1).
 */
function GallerySuggestions({ store, sections }: { store: DocumentStore; sections: readonly string[] }) {
  const t = useT();
  const doc = useSyncExternalStore(
    (notify) => store.subscribe(notify),
    () => store.getState().doc,
  );
  const suggestion = useMemo(() => suggestGallery(doc), [doc]);
  const rows = (
    [
      ['images', 'suggested_images', suggestion.images],
      ['music', 'suggested_music', suggestion.music],
    ] as const
  ).filter(([key, , ids]) => sections.includes(key) && ids.length > 0);
  if (!rows.length) return null;
  return (
    <div role="group" aria-label={t('studio/settings/suggestions_aria')} className="ps-suggest">
      {rows.map(([key, msg, ids]) => (
        <p key={key} className="ps-desc">
          {t(`studio/settings/${msg}`, { list: ids.join(', ') })}{' '}
          <button type="button" onClick={() => store.applyEdit(markAssets.build(doc, { ids: [...ids], on: true }), { label: markAssets.label instanceof Function ? markAssets.label({ ids: [...ids], on: true }) : markAssets.label, autoTest: true })}>
            {t('studio/settings/mark_n', { count: ids.length })}
          </button>
        </p>
      ))}
    </div>
  );
}
