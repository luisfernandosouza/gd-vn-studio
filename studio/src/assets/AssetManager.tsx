import { AssetThumb } from '../media';
import { AssetManage } from './AssetManage';
import '../settings/settings.css';
import './asset-manager.css';
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { useT } from '../i18n';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { useStreamView } from '../stream-mode/view';
import type { ProjectFs } from '../project-manager/fs';
import { useProjectSession } from '../project-manager/session';
import { CheckField, NumberField, SelectField, TextField } from '../settings/fields';
import {
  ASSET_TYPES,
  ASSET_FILTERS,
  assetTypeLabel,
  filterLabel,
  assetRows,
  assetsOf,
  buildCredit,
  commitImport,
  emptyCredit,
  filterCounts,
  filterRows,
  galleryOrder,
  gallerySectionOf,
  gallerySections,
  moveInGallery,
  planImport,
  retype,
  setAssetField,
  setCensored,
  setCredit,
  setGallery,
  setStage,
  validateCredit,
  validateStage,
  type AssetFilter,
  type AssetRecord,
  type AssetType,
  type CreditDraft,
  type ImportPlan,
  type ImportSource,
} from './model';

export interface AssetManagerProps {
  fs: ProjectFs;
  pickFolder?: (title: string) => Promise<string | null>;
  pickFiles?: (title: string) => Promise<string[] | null>;
  initialAssetId?: string;
}

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}


/** "De onde veio?" (Req §11.3): quem fez o asset e, se for de outra pessoa, os dados do crédito. */
function CreditForm({ value, onChange, licenseCandidates, licenseFileText, onLicenseFileText }: {
  value: CreditDraft;
  onChange: (c: CreditDraft) => void;
  /** Arquivos de licença achados na pasta importada (origens). */
  licenseCandidates?: string[];
  /** Edição de um asset já importado: o `license_file` é digitado (relativo a `assets/`). */
  licenseFileText?: string;
  onLicenseFileText?: (v: string) => void;
}) {
  const t = useT();
  return (
    <div className="am-credit">
      <TextField label={t('studio/assets/author')} value={value.author} hint={t('studio/assets/author_hint')} onChange={(v) => onChange({ ...value, author: v })} />
      <TextField label={t('studio/assets/license')} value={value.license} placeholder={'CC BY 4.0'} hint={t('studio/assets/license_hint')} onChange={(v) => onChange({ ...value, license: v })} />
      <TextField label={t('studio/assets/link')} value={value.url} placeholder={'https://example.com/package'} onChange={(v) => onChange({ ...value, url: v })} />
      <TextField label={t('studio/assets/notice')} value={value.notice} hint={t('studio/assets/notice_hint')} onChange={(v) => onChange({ ...value, notice: v })} />
      {licenseCandidates && (
        <SelectField
          label={t('studio/assets/license_file')}
          value={value.licenseSource ?? ''}
          options={[{ value: '', label: t('studio/assets/none') }, ...licenseCandidates.map((p) => ({ value: p, label: p.replace(/\\/g, '/').split('/').pop() ?? p }))]}
          hint={t('studio/assets/license_file_hint')}
          onChange={(v) => onChange({ ...value, licenseSource: v || null })}
        />
      )}
      {onLicenseFileText && <TextField label={t('studio/assets/license_file')} value={licenseFileText} hint={t('studio/assets/license_path_hint')} onChange={onLicenseFileText} />}
    </div>
  );
}

export function AssetManager({ fs, pickFolder, pickFiles, initialAssetId }: AssetManagerProps) {
  const t = useT();
  const store = useDocumentSession((s) => s.store);
  const current = useProjectSession((s) => s.current);
  const doc = useDoc(store);
  const [filter, setFilter] = useState<AssetFilter>('all');
  const [typeFilter, setTypeFilter] = useState<AssetType | 'all'>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(initialAssetId ?? null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [fromOthers, setFromOthers] = useState(false);
  const [credit, setCreditDraft] = useState<CreditDraft>(emptyCredit());
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // "Ir até lá" (M6-03): os erros que apontam para um asset abrem o Asset Manager nele.
  const streamView = useStreamView((s) => s.on);
  const revealSeq = useReveal((s) => s.seq);
  const [seenReveal, setSeenReveal] = useState(0);
  if (seenReveal !== revealSeq) {
    setSeenReveal(revealSeq);
    const target = useReveal.getState().target;
    if (target?.kind === 'asset' && target.assetId) setSelected(target.assetId);
  }

  const rows = useMemo(() => (doc ? assetRows(doc) : []), [doc]);
  const counts = useMemo(() => filterCounts(rows), [rows]);
  const visible = useMemo(() => filterRows(rows, { filter, type: typeFilter, query }), [rows, filter, typeFilter, query]);
  if (!store || !doc || !current) return null;
  const root = current.root;
  const existing = assetsOf(doc);
  const sections = gallerySections(doc);
  const fail = (e: unknown) => setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });

  const startImport = async (source: ImportSource | null) => {
    if (!source) return;
    setStatus(null);
    try {
      const next = await planImport(fs, source, existing);
      if (!next.candidates.length && !next.licenseFiles.length) {
        setStatus({ kind: 'error', text: t('studio/assets/none_found') });
        return;
      }
      setPlan(next);
      setFromOthers(false);
      setCreditDraft({ ...emptyCredit(), licenseSource: next.licenseFiles[0] ?? null });
    } catch (e) {
      fail(e);
    }
  };
  const chooseFolder = async () => {
    const path = await pickFolder?.(t('studio/assets/pick_folder'));
    if (path) await startImport({ kind: 'folder', path });
  };
  const chooseFiles = async () => {
    const paths = await pickFiles?.(t('studio/assets/pick_files'));
    if (paths?.length) await startImport({ kind: 'files', paths });
  };

  const creditErrors = fromOthers ? validateCredit(credit) : [];
  const chosen = plan?.candidates.filter((c) => c.include && !c.refused) ?? [];
  const confirmImport = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const { added } = await commitImport(fs, root, store, plan, fromOthers ? credit : null);
      setPlan(null);
      setSelected(added[0] ?? null);
      setStatus({ kind: 'ok', text: t(`studio/assets/imported_${added.length === 1 ? 'one' : 'many'}${fromOthers ? '_credit' : ''}`, { count: added.length }) });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const asset = selected ? existing[selected] : undefined;

  return (
    <section className="asset-manager" aria-labelledby="am-title">
      <h2 id="am-title">{t('studio/assets/title')}</h2>

      <fieldset className="ps-section">
        <legend>{t('studio/assets/import')}</legend>
        <p className="ps-desc">{t('studio/assets/import_desc')}</p>
        <div className="ps-inline">
          {pickFolder && (
            <button type="button" onClick={() => void chooseFolder()}>
              {t('studio/assets/import_folder')}
            </button>
          )}
          {pickFiles && (
            <button type="button" onClick={() => void chooseFiles()}>
              {t('studio/assets/import_files')}
            </button>
          )}
        </div>

        {plan && (
          <div className="am-plan" role="group" aria-label={t('studio/assets/plan_group')}>
            <h3>{t('studio/assets/plan_title', { folder: plan.folderName })}</h3>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('studio/assets/import')}</th>
                  <th scope="col">{t('studio/assets/col_file')}</th>
                  <th scope="col">{t('studio/assets/col_type')}</th>
                  <th scope="col">{t('studio/assets/col_id')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.candidates.map((c, i) => (
                  <tr key={c.source} className={c.refused ? 'am-refused' : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={t('studio/assets/import_check', { file: c.rel })}
                        checked={c.include && !c.refused}
                        disabled={!!c.refused}
                        onChange={(e) => setPlan({ ...plan, candidates: plan.candidates.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)) })}
                      />
                    </td>
                    <td>{c.rel}</td>
                    <td>
                      {c.refused ? (
                        <span role="alert">{c.refused}</span>
                      ) : (
                        <>
                          <select aria-label={t('studio/assets/type_of', { file: c.rel })} value={c.type} onChange={(e) => setPlan(retype(plan, i, e.target.value as AssetType, existing))}>
                            {ASSET_TYPES.map((ty) => (
                              <option key={ty} value={ty}>
                                {assetTypeLabel(ty)}
                              </option>
                            ))}
                          </select>
                          {c.ambiguous && <small className="am-ambiguous"> {t('studio/assets/confirm_type')}</small>}
                        </>
                      )}
                    </td>
                    <td>
                      <code>{c.id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <fieldset className="ps-section">
              <legend>{t('studio/assets/origin')}</legend>
              <div role="radiogroup" aria-label={t('studio/assets/origin')} className="ps-checks">
                <label>
                  <input type="radio" name="am-origin" checked={!fromOthers} onChange={() => setFromOthers(false)} /> {t('studio/assets/mine')}
                </label>
                <label>
                  <input type="radio" name="am-origin" checked={fromOthers} onChange={() => setFromOthers(true)} /> {t('studio/assets/others')}
                </label>
              </div>
              {fromOthers && (
                <>
                  <p className="ps-desc">{t('studio/assets/origin_all')}</p>
                  <CreditForm value={credit} onChange={setCreditDraft} licenseCandidates={plan.licenseFiles} />
                  {creditErrors.map((e) => (
                    <p key={e} role="alert" className="ps-warn">
                      {e}
                    </p>
                  ))}
                </>
              )}
            </fieldset>

            <div className="ps-actions">
              <button type="button" disabled={busy || !chosen.length || creditErrors.length > 0} onClick={() => void confirmImport()}>
                {t(chosen.length === 1 ? 'studio/assets/import_n_one' : 'studio/assets/import_n_many', { count: chosen.length })}
              </button>
              <button type="button" onClick={() => setPlan(null)}>
                {t('studio/assets/cancel')}
              </button>
            </div>
          </div>
        )}
        {status && (
          <p role={status.kind === 'error' ? 'alert' : 'status'} className={status.kind === 'error' ? 'ps-warn' : 'ps-ok'}>
            {status.text}
          </p>
        )}
      </fieldset>

      <div className="am-toolbar">
        <div role="group" aria-label={t('studio/assets/filters')} className="ps-checks">
          {ASSET_FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {`${filterLabel(f)} (${counts[f]})`}
            </button>
          ))}
        </div>
        <SelectField label={t('studio/assets/type_filter')} value={typeFilter} options={[{ value: 'all', label: t('studio/assets/all_types') }, ...ASSET_TYPES.map((ty) => ({ value: ty, label: assetTypeLabel(ty) }))]} onChange={(v) => setTypeFilter(v as AssetType | 'all')} />
        <TextField label={t('studio/assets/search')} value={query} onChange={setQuery} />
      </div>

      <div className="am-body">
        <ul className="am-list" aria-label={t('studio/assets/list')}>
          {visible.map((r) => (
            <li key={r.id}>
              <button type="button" aria-current={selected === r.id} onClick={() => setSelected(r.id)}>
                {/* O nome vem do texto ao lado: a miniatura é só para ver (F2.1). */}
                <span aria-hidden="true">
                  <AssetThumb path={r.asset.path} type={r.asset.type} alt={r.id} size={32} />
                </span>
                <span className="am-id">{r.id}</span>
                <span className="am-type">{assetTypeLabel(r.asset.type)}</span>
                {streamView && r.asset.censored && (
                  <span className="am-stream" data-stream-view>
                    {r.asset.censored.hide ? t('studio/assets/hidden_stream') : `→ ${r.asset.censored.replace_with ?? ''}`}
                  </span>
                )}
                {r.badges.map((b) => (
                  <span key={b} className={`am-badge am-badge-${b}`}>
                    {t(`studio/assets/badge_${b}`)}
                  </span>
                ))}
              </button>
            </li>
          ))}
          {!visible.length && <li className="ps-desc">{rows.length ? t('studio/assets/no_match') : t('studio/assets/no_assets')}</li>}
        </ul>

        {selected && asset && (
          <AssetDetail
            key={selected}
            id={selected}
            asset={asset}
            doc={doc}
            store={store}
            fs={fs}
            root={root}
            sections={sections}
            pickFiles={pickFiles}
            onStatus={setStatus}
            onRenamed={setSelected}
            onRemoved={() => setSelected(null)}
          />
        )}
      </div>
    </section>
  );
}

function AssetDetail({ id, asset, doc, store, fs, root, sections, pickFiles, onStatus, onRenamed, onRemoved }: {
  id: string;
  asset: AssetRecord;
  doc: LogicalDocument;
  store: DocumentStore;
  fs: ProjectFs;
  root: string;
  sections: string[];
  pickFiles?: (title: string) => Promise<string[] | null>;
  onStatus: (s: { kind: 'ok' | 'error'; text: string } | null) => void;
  onRenamed: (to: string) => void;
  onRemoved: () => void;
}) {
  const t = useT();
  const run = <A,>(fn: () => A) => {
    onStatus(null);
    try {
      return fn();
    } catch (e) {
      onStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      return undefined;
    }
  };
  const section = gallerySectionOf(asset.type);
  const sectionOn = section !== null && sections.includes(section);
  const order = section ? galleryOrder(doc, section) : [];
  const orderIndex = order.indexOf(id);

  return (
    <article className="am-detail" aria-label={t('studio/assets/asset_label', { id })}>
      <h3>{id}</h3>
      <p>
        <code>{asset.path}</code> · {assetTypeLabel(asset.type)}
      </p>

      <AssetManage id={id} asset={asset} doc={doc} store={store} fs={fs} root={root} pickFiles={pickFiles} run={run} onStatus={onStatus} onRenamed={onRenamed} onRemoved={onRemoved} />

      <fieldset className="ps-section">
        <legend>{t('studio/assets/credit_title')}</legend>
        <CreditEditor id={id} asset={asset} store={store} run={run} />
      </fieldset>

      {section && (
        <fieldset className="ps-section">
          <legend>{t('studio/assets/gallery')}</legend>
          {sectionOn ? (
            <>
              <CheckField label={t('studio/assets/show_gallery')} checked={asset.gallery === true} onChange={(on) => run(() => store.run(setGallery, { id, on }))} />
              {asset.gallery === true && (
                <div className="ps-inline" role="group" aria-label={t('studio/assets/gallery_order')}>
                  <span>
                    {t('studio/assets/position', { pos: orderIndex + 1, total: order.length, section: t(`studio/assets/section_${section}`) })}
                  </span>
                  <button type="button" disabled={orderIndex <= 0} onClick={() => run(() => store.run(moveInGallery, { id, to: orderIndex - 1 }))}>
                    {t('studio/assets/up')}
                  </button>
                  <button type="button" disabled={orderIndex < 0 || orderIndex >= order.length - 1} onClick={() => run(() => store.run(moveInGallery, { id, to: orderIndex + 1 }))}>
                    {t('studio/assets/down')}
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="ps-desc">{t('studio/assets/no_section', { section: t(`studio/assets/section_${section}`) })}</p>
          )}
        </fieldset>
      )}

      {asset.type === 'sprite' && (
        <fieldset className="ps-section">
          <legend>{t('studio/assets/stage')}</legend>
          <StageEditor id={id} asset={asset} store={store} run={run} />
        </fieldset>
      )}

      {['background', 'sprite', 'image', 'audio_music', 'audio_sfx', 'audio_voice'].includes(asset.type) && (
        <fieldset className="ps-section">
          <legend>{t('studio/assets/censored_title')}</legend>
          <CensoredEditor id={id} asset={asset} doc={doc} store={store} fs={fs} root={root} pickFiles={pickFiles} run={run} onStatus={onStatus} />
        </fieldset>
      )}

      <CheckField label={t('studio/assets/always')} checked={asset.always_include === true} hint={t('studio/assets/always_hint')} onChange={(on) => run(() => store.run(setAssetField, { id, key: 'always_include', value: on ? true : undefined }))} />
    </article>
  );
}

function CreditEditor({ id, asset, store, run }: { id: string; asset: AssetRecord; store: DocumentStore; run: <A>(fn: () => A) => A | undefined }) {
  const t = useT();
  const c = asset.credit;
  const [thirdParty, setThirdParty] = useState(!!c);
  const [draft, setDraft] = useState<CreditDraft>({ author: c?.author ?? '', license: c?.license ?? '', url: c?.url ?? '', notice: c?.notice ?? '', licenseSource: null });
  const [licenseFile, setLicenseFile] = useState(c?.license_file ?? '');
  const errors = thirdParty ? validateCredit(draft) : [];
  return (
    <>
      <div role="radiogroup" aria-label={t('studio/assets/credit_origin')} className="ps-checks">
        <label>
          <input type="radio" name={`am-origin-${id}`} checked={!thirdParty} onChange={() => { setThirdParty(false); if (asset.credit) run(() => store.run(setCredit, { id, credit: null })); }} /> {t('studio/assets/mine')}
        </label>
        <label>
          <input type="radio" name={`am-origin-${id}`} checked={thirdParty} onChange={() => setThirdParty(true)} /> {t('studio/assets/others')}
        </label>
      </div>
      {thirdParty && (
        <>
          <CreditForm value={draft} onChange={setDraft} licenseFileText={licenseFile} onLicenseFileText={setLicenseFile} />
          {errors.map((e) => (
            <p key={e} role="alert" className="ps-warn">
              {e}
            </p>
          ))}
          <div className="ps-actions">
            <button type="button" disabled={errors.length > 0} onClick={() => run(() => store.run(setCredit, { id, credit: buildCredit(draft, licenseFile.trim() || undefined) }))}>
              {t('studio/assets/save_credit')}
            </button>
          </div>
        </>
      )}
    </>
  );
}

function StageEditor({ id, asset, store, run }: { id: string; asset: AssetRecord; store: DocumentStore; run: <A>(fn: () => A) => A | undefined }) {
  const t = useT();
  const [ax, setAx] = useState<number | undefined>(asset.anchor?.[0] ?? 0.5);
  const [ay, setAy] = useState<number | undefined>(asset.anchor?.[1] ?? 1);
  const [scale, setScale] = useState<number | undefined>(asset.scale ?? 1);
  const anchor: [number, number] = [ax ?? NaN, ay ?? NaN];
  const errors = validateStage(anchor, scale ?? NaN);
  return (
    <>
      <p className="ps-desc">{t('studio/assets/stage_desc')}</p>
      <div className="ps-inline">
        <NumberField label={t('studio/assets/anchor_h')} value={ax} min={0} max={1} step={0.05} onChange={setAx} />
        <NumberField label={t('studio/assets/anchor_v')} value={ay} min={0} max={1} step={0.05} onChange={setAy} />
        <NumberField label={t('studio/assets/scale')} value={scale} min={0.05} max={10} step={0.05} onChange={setScale} />
      </div>
      <div className="am-stage" aria-hidden="true">
        <span className="am-anchor" style={{ left: `${(ax ?? 0.5) * 100}%`, top: `${(ay ?? 1) * 100}%` }} />
      </div>
      {errors.map((e) => (
        <p key={e} role="alert" className="ps-warn">
          {e}
        </p>
      ))}
      <div className="ps-actions">
        <button type="button" disabled={errors.length > 0} onClick={() => run(() => store.run(setStage, { id, anchor, scale }))}>
          {t('studio/assets/apply_stage')}
        </button>
      </div>
    </>
  );
}

function CensoredEditor({ id, asset, doc, store, fs, root, pickFiles, run, onStatus }: {
  id: string;
  asset: AssetRecord;
  doc: LogicalDocument;
  store: DocumentStore;
  fs: ProjectFs;
  root: string;
  pickFiles?: (title: string) => Promise<string[] | null>;
  run: <A>(fn: () => A) => A | undefined;
  onStatus: (s: { kind: 'ok' | 'error'; text: string } | null) => void;
}) {
  const t = useT();
  const mode = asset.censored?.hide ? 'hide' : asset.censored?.replace_with !== undefined ? 'replace' : 'none';
  const substitutes = Object.entries(assetsOf(doc)).filter(([sid, a]) => sid !== id && a.type === asset.type && !a.censored);
  const importSubstitute = async () => {
    const paths = await pickFiles?.(t('studio/assets/pick_sub', { id }));
    const first = paths?.[0];
    if (!first) return;
    try {
      const plan = await planImport(fs, { kind: 'files', paths: [first] }, assetsOf(doc));
      const index = plan.candidates.findIndex((c) => !c.refused);
      if (index < 0) throw new Error(plan.candidates[0]?.refused ?? t('studio/assets/file_refused'));
      // a substituta tem o mesmo tipo do asset (Req §11.2)
      const typed = retype(plan, index, asset.type, assetsOf(doc));
      const candidate = typed.candidates[index];
      if (!candidate) return;
      const wanted = `${id}_safe`;
      if (!assetsOf(doc)[wanted] && /^[a-z][a-z0-9_./-]{0,127}$/.test(wanted)) candidate.id = wanted;
      const { added } = await commitImport(fs, root, store, typed, null);
      store.run(setCensored, { id, censored: { replace_with: added[0] as string } });
      onStatus({ kind: 'ok', text: t('studio/assets/sub_imported', { id: added[0] as string }) });
    } catch (e) {
      onStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <>
      <div role="radiogroup" aria-label={t('studio/assets/censored_title')} className="ps-checks">
        <label>
          <input type="radio" name={`am-cens-${id}`} checked={mode === 'none'} onChange={() => run(() => store.run(setCensored, { id, censored: null }))} /> {t('studio/assets/cens_none')}
        </label>
        <label>
          <input type="radio" name={`am-cens-${id}`} checked={mode === 'hide'} onChange={() => run(() => store.run(setCensored, { id, censored: { hide: true } }))} /> {t('studio/assets/cens_hide')}
        </label>
        <label>
          <input
            type="radio"
            name={`am-cens-${id}`}
            checked={mode === 'replace'}
            disabled={!substitutes.length && mode !== 'replace'}
            onChange={() => substitutes[0] && run(() => store.run(setCensored, { id, censored: { replace_with: substitutes[0]?.[0] } }))}
          />{' '}
          {t('studio/assets/cens_replace')}
        </label>
      </div>
      {mode === 'replace' && (
        <SelectField
          label={t('studio/assets/substitute')}
          value={asset.censored?.replace_with ?? ''}
          options={[...new Set([asset.censored?.replace_with ?? '', ...substitutes.map(([sid]) => sid)])].filter(Boolean).map((v) => ({ value: v, label: v }))}
          onChange={(v) => run(() => store.run(setCensored, { id, censored: { replace_with: v } }))}
        />
      )}
      {pickFiles && (
        <button type="button" onClick={() => void importSubstitute()}>
          {t('studio/assets/import_sub')}
        </button>
      )}
    </>
  );
}
