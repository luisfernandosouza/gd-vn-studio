import '../settings/settings.css';
import './export.css';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DocumentStore, LogicalDocument } from '../document';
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
  SAVE_TAMPER_OPTIONS,
  saveKeyId,
  withSaveKeyId,
  type BuildDraft,
} from './model';
import { validateForExport } from './validate';

type Json = Record<string, unknown>;

const STEPS = ['Validação', 'Informações', 'Plataformas', 'Proteção', 'Arquivos de exportação', 'Gerar'] as const;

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
    const list = await (validate ? validate(doc) : validateForExport(fs, root, doc));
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
      else setError('A chave não foi importada. Escolha o arquivo .vnkey de quem fez o último build (também em Configurações do projeto › Chave de saves) e volte aqui.');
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
      const results: { title?: string; outcome: BuildOutcome }[] = [];
      for (const ed of editions) {
        const both = editions.length > 1;
        const outcome = await io.runBuild(
          { projectRoot: root, platforms: draft.platforms, outDir: both ? `${outDir}/${ed === 'standard' ? 'completa' : 'censurada'}` : outDir, edition: ed, newSaveKey: newKey, ...(pckTemplatesDir() ? { pckTemplates: pckTemplatesDir() as string } : {}) },
          (l) => setLog((prev) => [...prev, l]),
        );
        results.push({ ...(both ? { title: ed === 'standard' ? 'Edição completa' : 'Edição censurada' } : {}), outcome });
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
      <h2 id="export-title">Exportar</h2>
      <ol className="export-steps" aria-label="Etapas">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i === step ? 'step' : undefined} data-done={i < step}>
            {name}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="export-step">
          <h3>Validação</h3>
          {problems === null ? (
            <p role="status">Conferindo o projeto…</p>
          ) : blocking.length === 0 ? (
            <p role="status">O projeto está pronto para exportar{warnings.length ? `, com ${warnings.length} aviso(s)` : ''}.</p>
          ) : (
            <p role="alert">Corrija {blocking.length} erro(s) antes de exportar.</p>
          )}
          {[...blocking, ...warnings].map((p) => (
            <div key={p.key} className="problem" data-severity={p.severity} data-code={p.code}>
              <p>
                <strong>{p.severity === 'error' ? 'Erro' : 'Aviso'}:</strong> {p.message}
              </p>
              <p className="ps-desc">Em {p.place}</p>
              <button type="button" onClick={() => reveal(p.target)}>
                Ir até lá
              </button>
              <details>
                <summary>Detalhes</summary>
                <code>
                  [{p.code}] {p.detail}
                </code>
              </details>
            </div>
          ))}
          {blocking.length > 0 && (
            <button type="button" onClick={() => void runValidation()}>
              Conferir de novo
            </button>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="export-step">
          <h3>Informações do jogo</h3>
          <TextField label="Versão do jogo" value={draft.version} onChange={(v) => set({ version: v.trim() })} placeholder="1.0.0" hint="Aparece no nome do arquivo gerado." />
          <TextField label="Nome do executável" value={draft.executableName} onChange={(v) => set({ executableName: v })} hint="O nome do arquivo que o jogador abre, sem extensão." />
          <SelectField
            label="Ícone"
            value={draft.icon}
            onChange={(v) => set({ icon: v })}
            options={[{ value: '', label: 'Escolher…' }, ...iconCandidates(doc.assets).map((a) => ({ value: a.id, label: `${a.id} (${a.path})` }))]}
            hint="PNG quadrado de 512×512 ou maior. O Studio gera os formatos de cada sistema."
          />
          <TextField label="Empresa" value={draft.company} onChange={(v) => set({ company: v })} hint="Opcional. Aparece nas propriedades do arquivo no Windows." />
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
          <h3>Plataformas</h3>
          <table className="export-platforms">
            <thead>
              <tr>
                <th>Plataforma</th>
                <th>O que é preciso</th>
                <th>O que o jogador vê</th>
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
              label="Edição"
              value={edition}
              onChange={(v) => setEdition(v as EditionChoice)}
              options={[
                { value: 'standard', label: 'Completa (o jogador escolhe)' },
                { value: 'censored', label: 'Só a versão censurada' },
                { value: 'both', label: 'As duas, em pastas separadas' },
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
          <h3>Proteção</h3>
          <SelectField
            label="Saves modificados"
            value={draft.saveTamper}
            onChange={(v) => set({ saveTamper: v as BuildDraft['saveTamper'] })}
            options={SAVE_TAMPER_OPTIONS.map(([value, label]) => ({ value, label }))}
            hint="O que o jogo faz quando o jogador (ou outro programa) edita um arquivo de save."
          />
          <details>
            <summary>Avançado</summary>
            <CheckField
              label="Criptografar o pacote do jogo (PCK)"
              checked={draft.encryptPck}
              onChange={(v) => set({ encryptPck: v })}
              hint="Exige os templates do Godot compilados com a sua chave (guia: docs/guias/templates-com-criptografia.md). Sem eles, o build para com B012."
            />
          </details>
          {keyId && keyState === 'checking' && <p role="status">Conferindo a chave de saves…</p>}
          {keyMissing && (
            <div role="alert" className="export-stop" data-code="B017">
              <p>
                <strong>A chave de saves deste projeto não está neste computador.</strong> Este projeto já gerou um jogo (chave {keyId}). Gerar outra chave faria os saves dos jogadores
                aparecerem como modificados. Importe a chave de quem fez o último build.
              </p>
              <button type="button" onClick={() => void importKey()}>
                Importar chave de saves
              </button>
              <CheckField label="Gerar uma chave nova mesmo assim" checked={newKey} onChange={setNewKey} hint="Todos os saves de jogadores já existentes aparecerão como modificados." />
            </div>
          )}
          {keyId && newKey && <p role="alert">Uma chave nova será gerada: os saves de jogadores já existentes aparecerão como modificados.</p>}
        </div>
      )}

      {step === 4 && (
        <div className="export-step">
          <h3>Arquivos de exportação do Godot</h3>
          {templates === 'checking' && <p role="status">Conferindo…</p>}
          {templates === 'ready' && <p role="status">Os arquivos de exportação estão instalados.</p>}
          {templates === 'unknown' && <p role="status">O Studio confere os arquivos de exportação ao gerar e avisa se faltar algum.</p>}
          {templates === 'missing' && (
            <div role="alert" className="export-stop" data-code="B001">
              <p>Faltam os arquivos de exportação do Godot 4.7.2. Eles são baixados uma vez (cerca de 1 GB) e conferidos por hash.</p>
              {io.installTemplates ? (
                <button type="button" disabled={installing} onClick={() => void install()}>
                  {installing ? 'Baixando…' : 'Baixar arquivos de exportação'}
                </button>
              ) : (
                <p>Instale-os pelo Godot (Editor › Gerenciar templates de exportação) e abra esta etapa de novo.</p>
              )}
              {templateLog.length > 0 && <pre aria-label="Andamento do download">{templateLog.slice(-8).join('\n')}</pre>}
            </div>
          )}
        </div>
      )}

      {step === 5 && (
        <div className="export-step">
          <h3>Gerar o jogo</h3>
          <p>
            Versão <strong>{draft.version}</strong> para {draft.platforms.map((p) => PLATFORMS.find((x) => x.id === p)!.name).join(', ')}.
          </p>
          <TextField label="Pasta das entregas" value={outDir} onChange={(v) => (setOutDir(v), setOverwrite(false))} hint="“Escolher pasta…” muda a pasta-base desta máquina (preferência do Studio, não do projeto); dentro dela o jogo vai para <id do projeto>/<versão>." />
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
            Escolher pasta…
          </button>
          {exists && !outcomes && <CheckField label="Já existe um jogo desta versão nessa pasta. Substituir." checked={overwrite} onChange={setOverwrite} />}
          <button type="button" disabled={running || (exists && !overwrite) || !outDir} onClick={() => void build()}>
            {running ? 'Gerando…' : 'Gerar o jogo'}
          </button>
          {(running || log.length > 0) && (
            <pre className="export-log" aria-label="Andamento" aria-live="polite">
              {log.slice(-12).join('\n')}
            </pre>
          )}
          {outcomes?.map((o, i) => (
            <BuildReport key={i} {...(o.title ? { title: o.title } : {})} outcome={o.outcome} onReveal={(p) => void io.reveal(p)} onImportKey={() => void importKey()} />
          ))}
          {stopped?.action === 'import-key' && <p className="ps-desc">Depois de importar a chave, gere o jogo de novo.</p>}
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
            Voltar
          </button>
        )}
        {step < 5 && (
          <button type="button" disabled={!canNext} onClick={() => void next()}>
            Continuar
          </button>
        )}
        {onClose && (
          <button type="button" onClick={onClose}>
            Fechar
          </button>
        )}
      </div>
    </section>
  );
}
