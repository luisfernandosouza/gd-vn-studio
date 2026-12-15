import '../settings/settings.css';
import './export.css';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
import { createPoint, tagPointWithBuild, type HistoryPoint } from '../history';
import { useT } from '../i18n';
import { useDocumentSession } from '../document/session';
import { useReveal } from '../navigation/reveal';
import type { ProjectFs } from '../project-manager/fs';
import { pckTemplatesDir } from '../preferences/prefs';
import { useProjectSession } from '../project-manager/session';
import { applyProjectSettings } from '../settings/model';
import { CheckField, SelectField, TextField } from '../settings/fields';
import type { Problem } from '../validation/engine';
import { BuildReport } from './BuildReport';
import { nativeExportIo, rememberOutDir, type BuildOutcome, type EditionChoice, type ExportIo, type Platform, type TemplatesStatus } from './io';
import { explainStop } from './messages';
import {
  applyDraft,
  draftFromProject,
  draftIssues,
  hasCensoredContent,
  iconCandidates,
  iconFile,
  PLATFORMS,
  saveTamperOptions,
  saveKeyId,
  withSaveKeyId,
  type BuildDraft,
} from './model';
import { nativePluginIo } from '../plugin-manager/native-io';
import { validateForExport } from './validate';

type Json = Record<string, unknown>;

const STEPS = ['validation', 'info', 'platforms', 'protection', 'templates', 'build'] as const;

function useDoc(store: DocumentStore | null): LogicalDocument | undefined {
  return useSyncExternalStore(
    (notify) => (store ? store.subscribe(notify) : () => undefined),
    () => store?.getState().doc,
  );
}

export interface ExportWizardProps {
  fs: ProjectFs;
  store?: DocumentStore;
  io?: ExportIo;
  /** Troca o Content Validator (testes). */
  validate?: (doc: LogicalDocument) => Promise<readonly Problem[]>;
  onClose?: () => void;
}

/**
 * Assistente de exportação (Req §7.1) e relatório do build (Req §7.2): validação, informações do jogo,
 * plataformas e seus pré-requisitos, proteção (e a parada por falta da chave de saves, BS §8.1), arquivos
 * de exportação, e o build, que roda no mesmo motor da CLI (BS §1 princípio 5).
 */
export function ExportWizard({ fs, store: given, io: givenIo, validate, onClose }: ExportWizardProps) {
  const t = useT();
  const sessionStore = useDocumentSession((s) => s.store);
  const store = given ?? sessionStore;
  const doc = useDoc(store);
  const root = useProjectSession((s) => s.current?.root) ?? '';
  const io = useMemo(() => givenIo ?? nativeExportIo(), [givenIo]);
  const reveal = useReveal((s) => s.reveal);

  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<BuildDraft | null>(null);
  const [problems, setProblems] = useState<readonly Problem[] | null>(null);
  const [iconResult, setIconResult] = useState<{ icon: string; size: { width: number; height: number } | null } | null>(null);
  const [keyResult, setKeyResult] = useState<{ keyId: string; ok: boolean | null } | null>(null);
  const [newKey, setNewKey] = useState(false);
  const [templateResult, setTemplateResult] = useState<TemplatesStatus | null>(null);
  const [templateLog, setTemplateLog] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [edition, setEdition] = useState<EditionChoice>('standard');
  const [outDir, setOutDir] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [exists, setExists] = useState(false);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [outcomes, setOutcomes] = useState<{ title?: string; outcome: BuildOutcome }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const project = doc?.project as Json | undefined;
  const projectId = typeof project?.id === 'string' ? project.id : '';

  const runValidation = useCallback(async () => {
    if (!doc) return [];
    setProblems(null);
    const list = await (validate ? validate(doc) : validateForExport(fs, root, doc, await nativePluginIo(fs)));
    setProblems(list);
    return list;
  }, [doc, fs, root, validate]);

  // Passo 1: valida ao abrir.
  useEffect(() => {
    if (started.current || !doc) return;
    started.current = true;
    setDraft(draftFromProject(doc.project));
    void runValidation().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [doc, runValidation]);

  // Ícone: confere o tamanho do PNG escolhido. `undefined` = ainda conferindo.
  const icon = draft?.icon;
  useEffect(() => {
    if (!doc || !icon || !(icon in doc.assets)) return;
    const file = iconFile(root, doc.assets, icon);
    if (!file) return;
    let live = true;
    void io.iconSize(file).then((size) => live && setIconResult({ icon, size }));
    return () => {
      live = false;
    };
  }, [doc, icon, io, root]);
  const iconSize = icon && iconResult?.icon === icon ? iconResult.size : undefined;

  const keyId = project ? saveKeyId(project) : undefined;
  useEffect(() => {
    if (step !== 3 || !keyId) return;
    let live = true;
    void io.saveKeyAvailable(projectId, keyId, root).then((ok) => live && setKeyResult({ keyId, ok }));
    return () => {
      live = false;
    };
  }, [step, keyId, projectId, io, root]);
  const keyState: boolean | null | 'checking' = !keyId ? true : keyResult?.keyId === keyId ? keyResult.ok : 'checking';

  useEffect(() => {
    if (step !== 4) return;
    let live = true;
    void io.templates().then((s) => live && setTemplateResult(s));
    return () => {
      live = false;
    };
  }, [step, io]);
  const templates: TemplatesStatus | 'checking' = step === 4 ? (templateResult ?? 'checking') : 'checking';

  if (!store || !doc || !draft || !project) return null;

  const blocking = (problems ?? []).filter((p) => p.severity === 'error' && p.code !== 'R021');
  const warnings = (problems ?? []).filter((p) => p.severity === 'warning');
  const issues = draftIssues(draft, doc.assets, iconSize);
  const set = (patch: Partial<BuildDraft>) => setDraft({ ...draft, ...patch });
  const togglePlatform = (id: Platform, on: boolean) => set({ platforms: PLATFORMS.map((p) => p.id).filter((x) => (x === id ? on : draft.platforms.includes(x))) });
  const censored = hasCensoredContent(doc);
  const keyMissing = !!keyId && keyState === false && !newKey;

  const canNext = (() => {
    switch (step) {
      case 0:
        return problems !== null && blocking.length === 0;
      case 1:
        return !issues.some((i) => ['version', 'executableName', 'icon'].includes(i.field)) && iconSize !== undefined;
      case 2:
        return !issues.some((i) => i.field === 'platforms');
      case 3:
        return keyState !== 'checking' && !keyMissing;
      case 4:
        return templates !== 'checking' && templates !== 'missing';
      default:
        return false;
    }
  })();

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  /** Grava o que o autor decidiu em `project.json` (um passo de undo) antes de seguir. */
  const save = async () => {
    const next = applyDraft(doc.project, draft);
    if (JSON.stringify(next) !== JSON.stringify(doc.project)) await applyProjectSettings(store, next as never);
  };

  const next = async () => {
    setError(null);
    try {
      if (step === 1 || step === 3) await save();
      if (step === 4) {
        const dir = outDir || (await io.defaultOutDir(projectId, draft.version));
        setOutDir(dir);
        setExists(await io.outputExists(dir));
        setOverwrite(false);
      }
      setStep(step + 1);
    } catch (e) {
      fail(e);
    }
  };

  const importKey = async () => {
    try {
      if (await io.importSaveKey(projectId, root)) setKeyResult({ keyId: keyId ?? '', ok: await io.saveKeyAvailable(projectId, keyId ?? '', root) });
      else setError(t('studio/export/key_not_imported'));
    } catch (e) {
      fail(e);
    }
  };

  const install = async () => {
    setInstalling(true);
    setTemplateLog([]);
    try {
      await io.installTemplates!((l) => setTemplateLog((prev) => [...prev, l]));
      setTemplateResult(await io.templates());
    } catch (e) {
      fail(e);
    } finally {
      setInstalling(false);
    }
  };

  const editions: ('standard' | 'censored')[] = edition === 'both' ? ['standard', 'censored'] : [edition];

  const build = async () => {
    setError(null);
    setRunning(true);
    setLog([]);
    setOutcomes(null);
    try {
      // Revalida: o autor pode ter mudado o projeto desde o passo 1. R021 já foi tratado no passo 2.
      const again = await runValidation();
      const stillBlocking = again.filter((p) => p.severity === 'error');
      if (stillBlocking.length > 0) {
        setStep(0);
        return;
      }
      // Ponto automático antes de cada build (BS §9.3): grava o que falta e guarda o estado que vai gerar o build.
      let point: HistoryPoint | null = null;
      try {
        await store.flush();
        point = await createPoint(fs, root, { kind: 'build', reason: 'before-build' });
      } catch (e) {
        // o ponto é uma segurança a mais; não impede o build, mas o autor vê que ele não foi criado
        setLog((prev) => [...prev, t('studio/export/point_failed', { error: e instanceof Error ? e.message : String(e) })]);
      }
      const results: { title?: string; outcome: BuildOutcome }[] = [];
      for (const ed of editions) {
        const both = editions.length > 1;
        const outcome = await io.runBuild(
          { projectRoot: root, platforms: draft.platforms, outDir: both ? `${outDir}/${ed === 'standard' ? 'completa' : 'censurada'}` : outDir, edition: ed, newSaveKey: newKey, ...(pckTemplatesDir() ? { pckTemplates: pckTemplatesDir() as string } : {}) },
          (l) => setLog((prev) => [...prev, l]),
        );
        const buildId = outcome.manifest?.build_id;
        if (point && buildId) {
          await tagPointWithBuild(fs, root, point.id, buildId).catch((e: unknown) =>
            setLog((prev) => [...prev, t('studio/export/point_tag_failed', { id: buildId, error: e instanceof Error ? e.message : String(e) })]),
          );
        }
        results.push({ ...(both ? { title: t(ed === 'standard' ? 'studio/export/edition_full' : 'studio/export/edition_censored') } : {}), outcome });
        // A impressão digital da chave vai para o project.json no primeiro build de release (BS §8.1); o Git a leva às outras máquinas.
        const id = outcome.manifest?.protection?.save_key_id;
        if (id && id !== saveKeyId(store.getState().doc.project)) {
          await applyProjectSettings(store, withSaveKeyId(store.getState().doc.project, id) as never);
        }
        if (outcome.error) break;
      }
      setOutcomes(results);
      setNewKey(false);
    } catch (e) {
      fail(e);
    } finally {
      setRunning(false);
    }
  };

  const stopped = outcomes?.map((o) => explainStop(o.outcome)).find(Boolean);

  return (
    <section className="export-wizard" aria-labelledby="export-title">
      <h2 id="export-title">{t('studio/export/title')}</h2>
      <ol className="export-steps" aria-label={t('studio/export/steps_aria')}>
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i === step ? 'step' : undefined} data-done={i < step}>
            {t(`studio/export/step_${name}`)}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="export-step">
          <h3>{t('studio/export/step_validation')}</h3>
          {problems === null ? (
            <p role="status">{t('studio/export/checking_project')}</p>
          ) : blocking.length === 0 ? (
            <p role="status">{warnings.length ? t('studio/export/ready_warn', { count: warnings.length }) : t('studio/export/ready_plain')}</p>
          ) : (
            <p role="alert">{t('studio/export/fix_errors', { count: blocking.length })}</p>
          )}
          {[...blocking, ...warnings].map((p) => (
            <div key={p.key} className="problem" data-severity={p.severity} data-code={p.code}>
              <p>
                <strong>{t(p.severity === 'error' ? 'studio/export/sev_error' : 'studio/export/sev_warning')}:</strong> {p.message}
              </p>
              <p className="ps-desc">{t('studio/export/in_place', { place: p.place })}</p>
              <button type="button" onClick={() => reveal(p.target)}>
                {t('studio/export/go_there')}
              </button>
              <details>
                <summary>{t('studio/export/details')}</summary>
                <code>
                  [{p.code}] {p.detail}
                </code>
              </details>
            </div>
          ))}
          {blocking.length > 0 && (
            <button type="button" onClick={() => void runValidation()}>
              {t('studio/export/recheck')}
            </button>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="export-step">
          <h3>{t('studio/export/game_info')}</h3>
          <TextField label={t('studio/export/game_version')} value={draft.version} onChange={(v) => set({ version: v.trim() })} placeholder="1.0.0" hint={t('studio/export/version_hint')} />
          <TextField label={t('studio/export/exe_name')} value={draft.executableName} onChange={(v) => set({ executableName: v })} hint={t('studio/export/exe_hint')} />
          <SelectField
            label={t('studio/export/icon')}
            value={draft.icon}
            onChange={(v) => set({ icon: v })}
            options={[{ value: '', label: t('studio/export/choose_ellipsis') }, ...iconCandidates(doc.assets).map((a) => ({ value: a.id, label: `${a.id} (${a.path})` }))]}
            hint={t('studio/export/icon_hint')}
          />
          <TextField label={t('studio/export/company')} value={draft.company} onChange={(v) => set({ company: v })} hint={t('studio/export/company_hint')} />
          {issues
            .filter((i) => ['version', 'executableName', 'icon'].includes(i.field))
            .map((i) => (
              <p key={i.field} role="alert" className="export-issue" data-field={i.field}>
                {i.message}
              </p>
            ))}
        </div>
      )}

      {step === 2 && (
        <div className="export-step">
          <h3>{t('studio/export/step_platforms')}</h3>
          <table className="export-platforms">
            <thead>
              <tr>
                <th>{t('studio/export/col_platform')}</th>
                <th>{t('studio/export/col_needs')}</th>
                <th>{t('studio/export/col_player_sees')}</th>
              </tr>
            </thead>
            <tbody>
              {PLATFORMS.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <CheckField label={p.name} checked={draft.platforms.includes(p.id)} onChange={(on) => togglePlatform(p.id, on)} />
                  </th>
                  <td>{p.needs}</td>
                  <td>{p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {censored && (
            <SelectField
              label={t('studio/export/edition')}
              value={edition}
              onChange={(v) => setEdition(v as EditionChoice)}
              options={[
                { value: 'standard', label: t('studio/export/ed_standard') },
                { value: 'censored', label: t('studio/export/ed_censored') },
                { value: 'both', label: t('studio/export/ed_both') },
              ]}
            />
          )}
          {issues.some((i) => i.field === 'platforms') && (
            <p role="alert" className="export-issue">
              {issues.find((i) => i.field === 'platforms')!.message}
            </p>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="export-step">
          <h3>{t('studio/export/protection')}</h3>
          <SelectField
            label={t('studio/export/save_tamper')}
            value={draft.saveTamper}
            onChange={(v) => set({ saveTamper: v as BuildDraft['saveTamper'] })}
            options={saveTamperOptions().map(([value, label]) => ({ value, label }))}
            hint={t('studio/export/save_tamper_hint')}
          />
          <details>
            <summary>{t('studio/export/advanced')}</summary>
            <CheckField
              label={t('studio/export/encrypt_pck')}
              checked={draft.encryptPck}
              onChange={(v) => set({ encryptPck: v })}
              hint={t('studio/export/encrypt_hint')}
            />
          </details>
          {keyId && keyState === 'checking' && <p role="status">{t('studio/export/checking_key')}</p>}
          {keyMissing && (
            <div role="alert" className="export-stop" data-code="B017">
              <p>
                <strong>{t('studio/export/key_missing_h')}</strong> {t('studio/export/key_missing_b', { keyId: keyId })}
              </p>
              <button type="button" onClick={() => void importKey()}>
                {t('studio/export/import_key')}
              </button>
              <CheckField label={t('studio/export/new_key')} checked={newKey} onChange={setNewKey} hint={t('studio/export/new_key_hint')} />
            </div>
          )}
          {keyId && newKey && <p role="alert">{t('studio/export/new_key_warn')}</p>}
        </div>
      )}

      {step === 4 && (
        <div className="export-step">
          <h3>{t('studio/export/templates_h')}</h3>
          {templates === 'checking' && <p role="status">{t('studio/export/checking')}</p>}
          {templates === 'ready' && <p role="status">{t('studio/export/templates_ready')}</p>}
          {templates === 'unknown' && <p role="status">{t('studio/export/templates_unknown')}</p>}
          {templates === 'missing' && (
            <div role="alert" className="export-stop" data-code="B001">
              <p>{t('studio/export/templates_missing')}</p>
              {io.installTemplates ? (
                <button type="button" disabled={installing} onClick={() => void install()}>
                  {installing ? t('studio/export/downloading') : t('studio/export/download_templates')}
                </button>
              ) : (
                <p>{t('studio/export/install_in_godot')}</p>
              )}
              {templateLog.length > 0 && <pre aria-label={t('studio/export/download_progress')}>{templateLog.slice(-8).join('\n')}</pre>}
            </div>
          )}
        </div>
      )}

      {step === 5 && (
        <div className="export-step">
          <h3>{t('studio/export/build_h')}</h3>
          <p>
            {t('studio/export/build_summary', { version: draft.version, platforms: draft.platforms.map((p) => PLATFORMS.find((x) => x.id === p)!.name).join(', ') })}
          </p>
          <TextField label={t('studio/export/out_dir')} value={outDir} onChange={(v) => (setOutDir(v), setOverwrite(false))} hint={t('studio/export/out_dir_hint')} />
          <button
            type="button"
            onClick={() =>
              void io.pickOutDir().then(async (d) => {
                if (!d) return;
                rememberOutDir(d);
                const target = `${d.replace(/[\\/]+$/, '')}/${projectId}/${draft.version}`;
                setOutDir(target);
                setExists(await io.outputExists(target));
                setOverwrite(false);
              })
            }
          >
            {t('studio/export/choose_folder')}
          </button>
          {exists && !outcomes && <CheckField label={t('studio/export/overwrite')} checked={overwrite} onChange={setOverwrite} />}
          <button type="button" disabled={running || (exists && !overwrite) || !outDir} onClick={() => void build()}>
            {running ? t('studio/export/building') : t('studio/export/build_h')}
          </button>
          {(running || log.length > 0) && (
            <pre className="export-log" aria-label={t('studio/export/progress')} aria-live="polite">
              {log.slice(-12).join('\n')}
            </pre>
          )}
          {outcomes?.map((o, i) => (
            <BuildReport key={i} {...(o.title ? { title: o.title } : {})} outcome={o.outcome} onReveal={(p) => void io.reveal(p)} onImportKey={() => void importKey()} />
          ))}
          {stopped?.action === 'import-key' && <p className="ps-desc">{t('studio/export/after_import')}</p>}
        </div>
      )}

      {error && (
        <p role="alert" className="export-issue">
          {error}
        </p>
      )}

      <div className="export-nav">
        {step > 0 && step < 6 && (
          <button type="button" disabled={running} onClick={() => setStep(step - 1)}>
            {t('studio/export/back')}
          </button>
        )}
        {step < 5 && (
          <button type="button" disabled={!canNext} onClick={() => void next()}>
            {t('studio/export/next')}
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose}>
            {t('studio/export/close')}
          </button>
        )}
      </div>
    </section>
  );
}
