import { createStore, type StoreApi } from 'zustand/vanilla';
import type { DocumentGuard, DocumentStore, LogicalDocument } from '../document';
import type { ProjectFs } from '../project-manager/fs';
import { checkChapterScenes } from './approx';
import { checkEmptyTexts, tidyStepProblems } from './steps';
import { checkStory } from './story';
import { validateDocument, type Problem } from './engine';
import { normalizeRoot } from './files';
import { checkFontCoverage, fontCheckKey } from './fonts';
import { readExternalFiles } from './external';
import { loadValidatorSpecs, type ValidatorSpecs } from './specs';
import type { PluginManagerIo } from '../plugin-manager/io';

export interface ValidationState {
  /** `idle`: ainda não rodou; `running`: carregando as regras ou validando; `ready`: a lista está em dia. */
  status: 'idle' | 'running' | 'ready' | 'failed';
  problems: readonly Problem[];
  /** `revision` do documento que a lista reflete. */
  revision: number;
  /** Falha do próprio validador (não é problema do projeto). */
  failure: string | null;
}

export interface ValidationController {
  readonly store: StoreApi<ValidationState>;
  /** Liga a validação contínua ao documento: cada edição agenda uma nova rodada. */
  attach(doc: DocumentStore): void;
  /** Valida já e devolve a lista (espera as regras carregarem). */
  validateNow(): Promise<readonly Problem[]>;
  /** Relê plugin-lock e pastas de plugins do disco e valida de novo. */
  refreshExternal(): Promise<void>;
  /** Para o `guard` do documento: recusa edição de plugin que cria erro novo (Plugin SDK §10.4.1). */
  guard: DocumentGuard;
  dispose(): void;
}

export interface ValidationOptions {
  fs: ProjectFs;
  root: string;
  /** Espera após a última edição antes de validar. */
  debounceMs?: number;
  /** Disco, cache e rede do Plugin Manager: com ele, plugins de catálogo, GitHub e pacote trazem o manifesto (F2.2, #238). */
  manifestIo?: PluginManagerIo;
  /** Troca o carregamento das regras (testes). */
  loadSpecs?: () => Promise<ValidatorSpecs>;
}

/**
 * Validação contínua (Req §1 princípio 3, §6): depois de cada edição o Content Validator roda no
 * documento em memória, sem esperar a gravação, e a lista de problemas se atualiza sozinha. Edições em
 * sequência (digitar) viram uma rodada só.
 */
export function createValidationController(options: ValidationOptions): ValidationController {
  const { fs, root, debounceMs = 300, loadSpecs = loadValidatorSpecs, manifestIo } = options;
  const store = createStore<ValidationState>(() => ({ status: 'idle', problems: [], revision: -1, failure: null }));
  let specs: ValidatorSpecs | null = null;
  let external: Map<string, string> = new Map();
  let externalKey = '';
  let docStore: DocumentStore | null = null;
  let unsubscribe: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let lastRevision = -1;
  let cache: { doc: LogicalDocument; problems: Problem[] } | null = null;
  let ready: Promise<void> | null = null;

  const pluginsKey = (doc: LogicalDocument): string => JSON.stringify(doc.plugins);

  const ensure = (): Promise<void> => {
    ready ??= (async () => {
      specs = await loadSpecs();
      const doc = docStore?.getState().doc;
      if (doc) {
        external = await readExternalFiles(fs, root, doc, manifestIo);
        externalKey = pluginsKey(doc);
      }
    })();
    return ready;
  };

  // W020 lê os arquivos de fonte (assíncrono): o resultado fica guardado até o tema, as fontes ou os idiomas mudarem.
  let fontProblems: { key: string; problems: Problem[] } = { key: '', problems: [] };
  const readFonts = async (doc: LogicalDocument): Promise<void> => {
    const bytes = manifestIo?.bytes;
    const key = fontCheckKey(doc);
    if (!bytes || fontProblems.key === key) return;
    fontProblems = { key, problems: await checkFontCoverage(doc, normalizeRoot(root), (p) => bytes.readBytes(p)) };
    cache = null;
  };

  const compute = (doc: LogicalDocument): Problem[] => {
    if (cache?.doc === doc) return cache.problems;
    const problems = [...tidyStepProblems(validateDocument(specs!, { doc, root, external }), doc), ...checkChapterScenes(doc), ...checkStory(doc), ...checkEmptyTexts(doc), ...fontProblems.problems];
    cache = { doc, problems };
    return problems;
  };

  const run = async (): Promise<readonly Problem[]> => {
    if (!docStore || disposed) return store.getState().problems;
    store.setState({ status: 'running' });
    try {
      await ensure();
      const { doc, revision } = docStore.getState();
      if (pluginsKey(doc) !== externalKey) {
        external = await readExternalFiles(fs, root, doc, manifestIo);
        externalKey = pluginsKey(doc);
        cache = null;
      }
      await readFonts(doc);
      if (disposed) return store.getState().problems;
      const current = docStore.getState();
      // o autor seguiu digitando durante a leitura: a rodada da edição mais nova já está agendada
      if (current.revision !== revision) return store.getState().problems;
      const problems = compute(doc);
      lastRevision = revision;
      store.setState({ status: 'ready', problems, revision, failure: null });
      return problems;
    } catch (e) {
      store.setState({ status: 'failed', failure: e instanceof Error ? e.message : String(e) });
      return store.getState().problems;
    }
  };

  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, debounceMs);
  };

  return {
    store,
    attach(target) {
      docStore = target;
      unsubscribe?.();
      unsubscribe = target.subscribe((s) => {
        if (s.revision !== lastRevision) schedule();
      });
      void run();
    },
    async validateNow() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return run();
    },
    async refreshExternal() {
      externalKey = '\0';
      fontProblems = { key: '', problems: [] };
      cache = null;
      await this.validateNow();
    },
    guard(next, prev, source) {
      // Edições do Studio nunca são recusadas: o autor vê o problema na lista. Plugins só entram se não piorarem o projeto.
      if (source === 'studio' || !specs) return null;
      const before = new Set(compute(prev).filter((p) => p.severity === 'error').map((p) => p.key));
      const fresh = validateDocument(specs, { doc: next, root, external }).filter((p) => p.severity === 'error' && !before.has(p.key));
      return fresh.length ? `O Studio recusou a edição: ${fresh[0]!.message}` : null;
    },
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    },
  };
}
