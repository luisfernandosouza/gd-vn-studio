import '../settings/settings.css';
import './asset-manager.css';
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import { useStreamView } from '../stream-mode/view';
import type { ProjectFs } from '../project-manager/fs';
import { useProjectSession } from '../project-manager/session';
import { CheckField, NumberField, SelectField, TextField } from '../settings/fields';
import {
  ASSET_TYPES,
  ASSET_TYPE_LABELS,
  FILTER_LABELS,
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

const SECTION_LABEL = { images: 'Imagens', music: 'Músicas' } as const;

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
  return (
    <div className="am-credit">
      <TextField label="Autor" value={value.author} hint="Quem deve ser creditado, como a licença pede." onChange={(v) => onChange({ ...value, author: v })} />
      <TextField label="Licença" value={value.license} placeholder="CC BY 4.0" hint="No idioma da licença; o Studio sugere inglês." onChange={(v) => onChange({ ...value, license: v })} />
      <TextField label="Link" value={value.url} placeholder="https://exemplo.com/pacote" onChange={(v) => onChange({ ...value, url: v })} />
      <TextField label="Texto que a licença pede" value={value.notice} hint="Só se a licença exigir um texto exato." onChange={(v) => onChange({ ...value, notice: v })} />
      {licenseCandidates && (
        <SelectField
          label="Arquivo da licença"
          value={value.licenseSource ?? ''}
          options={[{ value: '', label: 'Nenhum' }, ...licenseCandidates.map((p) => ({ value: p, label: p.replace(/\\/g, '/').split('/').pop() ?? p }))]}
          hint="ReadMe, LICENSE, OFL.txt ou CREDITS achados na pasta."
          onChange={(v) => onChange({ ...value, licenseSource: v || null })}
        />
      )}
      {onLicenseFileText && <TextField label="Arquivo da licença" value={licenseFileText} hint="Relativo a assets/, por exemplo licenses/pacote/OFL.txt." onChange={onLicenseFileText} />}
    </div>
  );
}

const BADGE_LABEL = { gallery: 'Galeria', credit: 'De terceiros', censored: 'Modo stream' } as const;

export function AssetManager({ fs, pickFolder, pickFiles, initialAssetId }: AssetManagerProps) {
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
        setStatus({ kind: 'error', text: 'Não encontrei arquivos para importar.' });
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
    const path = await pickFolder?.('Pasta de assets para importar');
    if (path) await startImport({ kind: 'folder', path });
  };
  const chooseFiles = async () => {
    const paths = await pickFiles?.('Arquivos para importar');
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
      setStatus({ kind: 'ok', text: `${added.length} ${added.length === 1 ? 'asset importado' : 'assets importados'}${fromOthers ? ' com crédito' : ''}.` });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const asset = selected ? existing[selected] : undefined;

  return (
    <section className="asset-manager" aria-labelledby="am-title">
      <h2 id="am-title">Asset Manager</h2>

      <fieldset className="ps-section">
        <legend>Importar</legend>
        <p className="ps-desc">Escolha uma pasta ou arquivos. O Studio copia para assets/, propõe o tipo e gera os IDs pelo nome dos arquivos.</p>
        <div className="ps-inline">
          {pickFolder && (
            <button type="button" onClick={() => void chooseFolder()}>
              Importar pasta…
            </button>
          )}
          {pickFiles && (
            <button type="button" onClick={() => void chooseFiles()}>
              Importar arquivos…
            </button>
          )}
        </div>

        {plan && (
          <div className="am-plan" role="group" aria-label="Importação em andamento">
            <h3>Importar de “{plan.folderName}”</h3>
            <table>
              <thead>
                <tr>
                  <th scope="col">Importar</th>
                  <th scope="col">Arquivo</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">ID</th>
                </tr>
              </thead>
              <tbody>
                {plan.candidates.map((c, i) => (
                  <tr key={c.source} className={c.refused ? 'am-refused' : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Importar ${c.rel}`}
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
                          <select aria-label={`Tipo de ${c.rel}`} value={c.type} onChange={(e) => setPlan(retype(plan, i, e.target.value as AssetType, existing))}>
                            {ASSET_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {ASSET_TYPE_LABELS[t]}
                              </option>
                            ))}
                          </select>
                          {c.ambiguous && <small className="am-ambiguous"> confirme o tipo</small>}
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
              <legend>De onde veio?</legend>
              <div role="radiogroup" aria-label="De onde veio?" className="ps-checks">
                <label>
                  <input type="radio" name="am-origin" checked={!fromOthers} onChange={() => setFromOthers(false)} /> Fiz eu / minha equipe
                </label>
                <label>
                  <input type="radio" name="am-origin" checked={fromOthers} onChange={() => setFromOthers(true)} /> De outra pessoa ou pacote
                </label>
              </div>
              {fromOthers && (
                <>
                  <p className="ps-desc">A resposta vale para todos os arquivos desta importação.</p>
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
                {`Importar ${chosen.length} ${chosen.length === 1 ? 'arquivo' : 'arquivos'}`}
              </button>
              <button type="button" onClick={() => setPlan(null)}>
                Cancelar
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
        <div role="group" aria-label="Filtros" className="ps-checks">
          {(Object.keys(FILTER_LABELS) as AssetFilter[]).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {`${FILTER_LABELS[f]} (${counts[f]})`}
            </button>
          ))}
        </div>
        <SelectField label="Tipo" value={typeFilter} options={[{ value: 'all', label: 'Todos os tipos' }, ...ASSET_TYPES.map((t) => ({ value: t, label: ASSET_TYPE_LABELS[t] }))]} onChange={(v) => setTypeFilter(v as AssetType | 'all')} />
        <TextField label="Buscar" value={query} onChange={setQuery} />
      </div>

      <div className="am-body">
        <ul className="am-list" aria-label="Assets">
          {visible.map((r) => (
            <li key={r.id}>
              <button type="button" aria-current={selected === r.id} onClick={() => setSelected(r.id)}>
                <span className="am-id">{r.id}</span>
                <span className="am-type">{ASSET_TYPE_LABELS[r.asset.type]}</span>
                {streamView && r.asset.censored && (
                  <span className="am-stream" data-stream-view>
                    {r.asset.censored.hide ? 'escondido no modo stream' : `→ ${r.asset.censored.replace_with ?? ''}`}
                  </span>
                )}
                {r.badges.map((b) => (
                  <span key={b} className={`am-badge am-badge-${b}`}>
                    {BADGE_LABEL[b]}
                  </span>
                ))}
              </button>
            </li>
          ))}
          {!visible.length && <li className="ps-desc">{rows.length ? 'Nenhum asset com este filtro.' : 'Este projeto ainda não tem assets.'}</li>}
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
          />
        )}
      </div>
    </section>
  );
}

function AssetDetail({ id, asset, doc, store, fs, root, sections, pickFiles, onStatus }: {
  id: string;
  asset: AssetRecord;
  doc: LogicalDocument;
  store: DocumentStore;
  fs: ProjectFs;
  root: string;
  sections: string[];
  pickFiles?: (title: string) => Promise<string[] | null>;
  onStatus: (s: { kind: 'ok' | 'error'; text: string } | null) => void;
}) {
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
    <article className="am-detail" aria-label={`Asset ${id}`}>
      <h3>{id}</h3>
      <p>
        <code>{asset.path}</code> · {ASSET_TYPE_LABELS[asset.type]}
      </p>

      <fieldset className="ps-section">
        <legend>Crédito</legend>
        <CreditEditor id={id} asset={asset} store={store} run={run} />
      </fieldset>

      {section && (
        <fieldset className="ps-section">
          <legend>Galeria</legend>
          {sectionOn ? (
            <>
              <CheckField label="Mostrar na galeria" checked={asset.gallery === true} onChange={(on) => run(() => store.run(setGallery, { id, on }))} />
              {asset.gallery === true && (
                <div className="ps-inline" role="group" aria-label="Ordem na galeria">
                  <span>
                    Posição {orderIndex + 1} de {order.length} ({SECTION_LABEL[section]})
                  </span>
                  <button type="button" disabled={orderIndex <= 0} onClick={() => run(() => store.run(moveInGallery, { id, to: orderIndex - 1 }))}>
                    Subir
                  </button>
                  <button type="button" disabled={orderIndex < 0 || orderIndex >= order.length - 1} onClick={() => run(() => store.run(moveInGallery, { id, to: orderIndex + 1 }))}>
                    Descer
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="ps-desc">A galeria do projeto não tem a seção “{SECTION_LABEL[section]}”. Ligue em Configurações do projeto → Galeria para marcar este asset.</p>
          )}
        </fieldset>
      )}

      {asset.type === 'sprite' && (
        <fieldset className="ps-section">
          <legend>Palco</legend>
          <StageEditor id={id} asset={asset} store={store} run={run} />
        </fieldset>
      )}

      {['background', 'sprite', 'image', 'audio_music', 'audio_sfx', 'audio_voice'].includes(asset.type) && (
        <fieldset className="ps-section">
          <legend>Versão censurada</legend>
          <CensoredEditor id={id} asset={asset} doc={doc} store={store} fs={fs} root={root} pickFiles={pickFiles} run={run} onStatus={onStatus} />
        </fieldset>
      )}

      <CheckField label="Incluir no build mesmo sem uso" checked={asset.always_include === true} hint="Para arquivos que só um plugin lê." onChange={(on) => run(() => store.run(setAssetField, { id, key: 'always_include', value: on ? true : undefined }))} />
    </article>
  );
}

function CreditEditor({ id, asset, store, run }: { id: string; asset: AssetRecord; store: DocumentStore; run: <A>(fn: () => A) => A | undefined }) {
  const c = asset.credit;
  const [thirdParty, setThirdParty] = useState(!!c);
  const [draft, setDraft] = useState<CreditDraft>({ author: c?.author ?? '', license: c?.license ?? '', url: c?.url ?? '', notice: c?.notice ?? '', licenseSource: null });
  const [licenseFile, setLicenseFile] = useState(c?.license_file ?? '');
  const errors = thirdParty ? validateCredit(draft) : [];
  return (
    <>
      <div role="radiogroup" aria-label="De onde veio este asset?" className="ps-checks">
        <label>
          <input type="radio" name={`am-origin-${id}`} checked={!thirdParty} onChange={() => { setThirdParty(false); if (asset.credit) run(() => store.run(setCredit, { id, credit: null })); }} /> Fiz eu / minha equipe
        </label>
        <label>
          <input type="radio" name={`am-origin-${id}`} checked={thirdParty} onChange={() => setThirdParty(true)} /> De outra pessoa ou pacote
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
              Salvar crédito
            </button>
          </div>
        </>
      )}
    </>
  );
}

function StageEditor({ id, asset, store, run }: { id: string; asset: AssetRecord; store: DocumentStore; run: <A>(fn: () => A) => A | undefined }) {
  const [ax, setAx] = useState<number | undefined>(asset.anchor?.[0] ?? 0.5);
  const [ay, setAy] = useState<number | undefined>(asset.anchor?.[1] ?? 1);
  const [scale, setScale] = useState<number | undefined>(asset.scale ?? 1);
  const anchor: [number, number] = [ax ?? NaN, ay ?? NaN];
  const errors = validateStage(anchor, scale ?? NaN);
  return (
    <>
      <p className="ps-desc">A âncora é o ponto do sprite que fica na posição do palco (padrão: centro dos pés). A escala 1,0 usa o tamanho da imagem.</p>
      <div className="ps-inline">
        <NumberField label="Âncora horizontal" value={ax} min={0} max={1} step={0.05} onChange={setAx} />
        <NumberField label="Âncora vertical" value={ay} min={0} max={1} step={0.05} onChange={setAy} />
        <NumberField label="Escala" value={scale} min={0.05} max={10} step={0.05} onChange={setScale} />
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
          Aplicar palco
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
  const mode = asset.censored?.hide ? 'hide' : asset.censored?.replace_with !== undefined ? 'replace' : 'none';
  const substitutes = Object.entries(assetsOf(doc)).filter(([sid, a]) => sid !== id && a.type === asset.type && !a.censored);
  const importSubstitute = async () => {
    const paths = await pickFiles?.('Versão censurada de ' + id);
    const first = paths?.[0];
    if (!first) return;
    try {
      const plan = await planImport(fs, { kind: 'files', paths: [first] }, assetsOf(doc));
      const index = plan.candidates.findIndex((c) => !c.refused);
      if (index < 0) throw new Error(plan.candidates[0]?.refused ?? 'Arquivo não aceito.');
      // a substituta tem o mesmo tipo do asset (Req §11.2)
      const typed = retype(plan, index, asset.type, assetsOf(doc));
      const candidate = typed.candidates[index];
      if (!candidate) return;
      const wanted = `${id}_safe`;
      if (!assetsOf(doc)[wanted] && /^[a-z][a-z0-9_./-]{0,127}$/.test(wanted)) candidate.id = wanted;
      const { added } = await commitImport(fs, root, store, typed, null);
      store.run(setCensored, { id, censored: { replace_with: added[0] as string } });
      onStatus({ kind: 'ok', text: `Substituta importada como ${added[0]}.` });
    } catch (e) {
      onStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <>
      <div role="radiogroup" aria-label="Versão censurada" className="ps-checks">
        <label>
          <input type="radio" name={`am-cens-${id}`} checked={mode === 'none'} onChange={() => run(() => store.run(setCensored, { id, censored: null }))} /> Sem versão censurada
        </label>
        <label>
          <input type="radio" name={`am-cens-${id}`} checked={mode === 'hide'} onChange={() => run(() => store.run(setCensored, { id, censored: { hide: true } }))} /> Esconder no modo stream
        </label>
        <label>
          <input
            type="radio"
            name={`am-cens-${id}`}
            checked={mode === 'replace'}
            disabled={!substitutes.length && mode !== 'replace'}
            onChange={() => substitutes[0] && run(() => store.run(setCensored, { id, censored: { replace_with: substitutes[0]?.[0] } }))}
          />{' '}
          Trocar por outro asset
        </label>
      </div>
      {mode === 'replace' && (
        <SelectField
          label="Substituta"
          value={asset.censored?.replace_with ?? ''}
          options={[...new Set([asset.censored?.replace_with ?? '', ...substitutes.map(([sid]) => sid)])].filter(Boolean).map((v) => ({ value: v, label: v }))}
          onChange={(v) => run(() => store.run(setCensored, { id, censored: { replace_with: v } }))}
        />
      )}
      {pickFiles && (
        <button type="button" onClick={() => void importSubstitute()}>
          Importar substituta…
        </button>
      )}
    </>
  );
}
