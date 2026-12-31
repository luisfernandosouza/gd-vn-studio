import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ProjectFs } from '../project-manager/fs';
import { t } from '../i18n';
import { VNError } from './errors';
import { applyPatch, withTests, type EditSource, type Operation } from './patch';
import { backupConflict, cloneDiskState, commitSave, findExternalChanges, planSave, type DiskState, type ExternalChange, type LogicalDocument, type SavePlan } from './logical-document';
import { getValue, parsePointer } from './pointer';
import { lab, type Label } from './label';

/** Um passo de undo: o patch aplicado, o inverso e o que o autor vê no menu ("Desfazer <label>"). */
export interface HistoryEntry {
  label: Label;
  source: EditSource;
  forward: Operation[];
  inverse: Operation[];
  at: number;
  coalesceKey?: string;
}

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/** Arquivos que outro programa mudou e que a gravação ia sobrescrever: o autor escolhe qual versão fica. */
export interface SaveConflict {
  files: { rel: string; title: string }[];
}

export interface DocumentState {
  doc: LogicalDocument;
  undoStack: readonly HistoryEntry[];
  redoStack: readonly HistoryEntry[];
  saveStatus: SaveStatus;
  saveError: string | null;
  /** Preenchido quando a gravação parou para perguntar (`saveStatus` fica `error` até a resposta). */
  conflict: SaveConflict | null;
  /** Sobe a cada mudança do documento (edição, undo, redo ou recarga). */
  revision: number;
}

export interface EditOptions {
  label?: Label;
  source?: EditSource;
  /**
   * Edições seguidas com a mesma chave em até `coalesceWindowMs` viram um passo só (digitar numa fala
   * não enche o histórico de uma letra por passo).
   */
  coalesceKey?: string;
  /** Acrescenta os `test` que faltam (comandos do Studio). Plugins mandam os próprios `test`. */
  autoTest?: boolean;
}

/** Comando do Studio: recebe o documento e devolve operações; o inverso vem do patch aplicado. */
export interface Command<A = void> {
  id: string;
  label: Label | ((args: A) => Label);
  build(doc: LogicalDocument, args: A): Operation[];
}

/** Valida o documento resultante; devolve a mensagem de recusa ou `null` (ligado ao validador no M6-03). */
export type DocumentGuard = (next: LogicalDocument, prev: LogicalDocument, source: EditSource) => string | null;

export interface DocumentStoreOptions {
  fs: ProjectFs;
  root: string;
  doc: LogicalDocument;
  disk: DiskState;
  /** Quanto esperar entre a primeira edição não gravada e a gravação. Req §8: até 2 s; o padrão deixa folga. */
  saveDelayMs?: number;
  /** Tempo até tentar de novo depois de uma gravação que falhou. */
  retryDelayMs?: number;
  /** Quanto esperar por uma gravação antes de tratá-la como travada e mostrar o erro com "Tentar de novo" (#282). */
  saveTimeoutMs?: number;
  coalesceWindowMs?: number;
  maxHistory?: number;
  guard?: DocumentGuard;
  now?: () => number;
}

export interface DocumentStore extends StoreApi<DocumentState> {
  applyEdit(ops: readonly Operation[], options?: EditOptions): HistoryEntry;
  run<A>(command: Command<A>, ...args: A extends void ? [] : [A]): HistoryEntry;
  undo(): HistoryEntry | null;
  redo(): HistoryEntry | null;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Trecho do documento lógico (SDK §10.3 `getDocument`); para plugins, sem `/project/build/signing`. */
  getDocument(pointer?: string, source?: EditSource): unknown;
  /** Grava o que estiver pendente agora e espera terminar. */
  flush(): Promise<void>;
  /**
   * Resposta ao `conflict`. `studio` grava a versão do Studio; `disk` desiste do que não foi gravado (quem chama recarrega
   * o projeto). A versão que perde vai antes para `.vnstudio/conflicts/`; devolve essa pasta.
   */
  resolveConflict(keep: 'studio' | 'disk'): Promise<string | null>;
  /** Troca o documento (recarga do disco ou restauração de versão); zera o histórico. */
  replaceDocument(doc: LogicalDocument, disk: DiskState): void;
  /** Grava o que falta e para os timers. */
  dispose(): Promise<void>;
}

const SIGNING = ['project', 'build', 'signing'];

function redact(pointer: string, value: unknown): unknown {
  const seg = parsePointer(pointer);
  if (seg.length > SIGNING.length && SIGNING.every((s, i) => seg[i] === s)) return value;
  if (seg.length >= SIGNING.length && SIGNING.every((s, i) => seg[i] === s)) throw new VNError('FORBIDDEN_PATH', `${pointer}: este trecho não é exposto a plugins.`);
  if (typeof value !== 'object' || value === null) return value;
  const copy = structuredClone(value) as Record<string, unknown>;
  let node: unknown = copy;
  const rest = SIGNING.slice(seg.length);
  if (!SIGNING.slice(0, seg.length).every((s, i) => seg[i] === s)) return copy;
  for (let i = 0; i < rest.length - 1; i++) {
    node = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[rest[i] as string] : undefined;
  }
  if (typeof node === 'object' && node !== null) delete (node as Record<string, unknown>)[rest[rest.length - 1] as string];
  return copy;
}

/** Título da entidade que mora no arquivo, para o autor reconhecer; sem entidade, o próprio caminho. */
function titleOfFile(doc: LogicalDocument, disk: DiskState, rel: string): string {
  const key = [...disk.entityFiles].find(([, file]) => file === rel)?.[0];
  if (!key) return rel;
  const [kind = '', id = ''] = key.split('/');
  const entity = (doc as unknown as Record<string, Record<string, Record<string, unknown>>>)[kind]?.[id];
  return String(entity?.title ?? entity?.name ?? id);
}

const STALE = Symbol('stale');
/** Esquece o que se sabe do disco: o próximo `planSave` regrava todas as seções, entidades e traduções. */
function forgetDisk(disk: DiskState): void {
  disk.savedTexts.clear();
  for (const key of disk.savedRefs.keys()) disk.savedRefs.set(key, STALE);
}

export function createDocumentStore(options: DocumentStoreOptions): DocumentStore {
  const { fs, root } = options;
  const saveDelay = options.saveDelayMs ?? 1000;
  const retryDelay = options.retryDelayMs ?? 2000;
  const saveTimeout = options.saveTimeoutMs ?? 30_000;
  const coalesceWindow = options.coalesceWindowMs ?? 1000;
  const maxHistory = options.maxHistory ?? 1000;
  const now = options.now ?? Date.now;
  let disk = options.disk;
  let savedRevision = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let disposed = false;
  /** Uma gravação que estourou o tempo terminou depois: o que se sabe do disco não vale mais e tudo é regravado (#282). */
  let needsFullRewrite = false;
  /** Textos de gravações que falharam no meio: podem estar no disco sem constar em `disk`. */
  const attempted = new Map<string, Set<string>>();
  let pendingConflict: { plan: SavePlan; changes: ExternalChange[] } | null = null;

  const store = createStore<DocumentState>()(() => ({
    doc: options.doc,
    undoStack: [],
    redoStack: [],
    saveStatus: 'saved',
    saveError: null,
    conflict: null,
    revision: 0,
  }));

  const schedule = (delay: number) => {
    if (timer || disposed) return;
    timer = setTimeout(() => {
      timer = null;
      void save();
    }, delay);
  };

  /**
   * Espera `work`, mas desiste depois de `saveTimeout`: uma gravação que nunca responde não pode prender o autosave (#282).
   * Se a gravação abandonada terminar mais tarde (com sucesso ou erro), ela pode ter escrito arquivos antigos por cima dos novos
   * e apagado o diário da gravação nova; por isso marca o disco como desconhecido e agenda uma regravação completa.
   */
  const withTimeout = <T,>(work: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let abandoned = false;
      const handle = setTimeout(() => {
        abandoned = true;
        reject(new Error(t('studio/save/timeout', { seconds: Math.round(saveTimeout / 1000) })));
      }, saveTimeout);
      const late = (): void => {
        if (!abandoned || disposed) return;
        needsFullRewrite = true;
        if (!inFlight) {
          savedRevision = -1;
          store.setState((s) => (s.saveStatus === 'error' ? s : { saveStatus: 'dirty' }));
        }
        schedule(saveDelay);
      };
      work.then(
        (v) => {
          clearTimeout(handle);
          resolve(v);
          late();
        },
        (e: unknown) => {
          clearTimeout(handle);
          reject(e);
          late();
        },
      );
    });

  /** Grava em laço até alcançar a revisão atual; uma gravação por vez. */
  const save = (): Promise<void> => {
    if (inFlight) return inFlight;
    if (pendingConflict && store.getState().conflict) return Promise.resolve(); // espera o autor escolher
    // Sem nada pendente o laço abaixo não espera por nada: o `finally` rodaria antes da atribuição, e `inFlight`
    // guardaria para sempre uma gravação já terminada, desligando o autosave até reabrir o projeto.
    if (savedRevision === store.getState().revision) return Promise.resolve();
    inFlight = (async () => {
      try {
        while (savedRevision !== store.getState().revision) {
          const { doc, revision } = store.getState();
          store.setState({ saveStatus: 'saving' });
          let trial: DiskState;
          const full = needsFullRewrite;
          needsFullRewrite = false;
          try {
            trial = cloneDiskState(disk);
            if (full) forgetDisk(trial);
            const plan = planSave(doc, trial);
            // numa regravação completa não se sabe o que estava no disco: não há com o que comparar
            const changes = full ? [] : await withTimeout(findExternalChanges(fs, root, plan, disk, attempted));
            if (changes.length > 0) {
              pendingConflict = { plan, changes };
              const files = changes.map(({ rel }) => ({ rel, title: titleOfFile(doc, disk, rel) }));
              store.setState({ saveStatus: 'error', saveError: t('studio/conflict/status'), conflict: { files } });
              return;
            }
            for (const [rel, text] of plan.writes) (attempted.get(rel) ?? attempted.set(rel, new Set()).get(rel)!).add(text);
            await withTimeout(commitSave(fs, root, plan, trial));
            attempted.clear();
          } catch (e) {
            // A volta falhou: a regravação completa continua pendente para a próxima tentativa.
            needsFullRewrite ||= full;
            store.setState({ saveStatus: 'error', saveError: e instanceof Error ? e.message : String(e) });
            schedule(retryDelay);
            return;
          }
          disk = trial;
          // Uma gravação abandonada terminou durante esta: mais uma volta, regravando tudo.
          savedRevision = needsFullRewrite ? -1 : revision;
          pendingConflict = null;
          store.setState({ saveStatus: savedRevision === store.getState().revision ? 'saved' : 'dirty', saveError: null, conflict: null });
        }
      } finally {
        inFlight = null;
        // Nunca deixa uma edição sem gravação agendada (nem "Salvando…" para sempre).
        if (!disposed && savedRevision !== store.getState().revision && store.getState().saveStatus !== 'error') schedule(saveDelay);
      }
    })();
    return inFlight;
  };

  const commit = (patch: Partial<DocumentState>) => {
    store.setState((s) => ({ ...patch, revision: s.revision + 1, saveStatus: 'dirty' }));
    schedule(saveDelay);
  };

  const applyEdit: DocumentStore['applyEdit'] = (ops, edit = {}) => {
    const source = edit.source ?? 'studio';
    const prev = store.getState();
    const input = edit.autoTest ? withTests(prev.doc, ops) : ops;
    const result = applyPatch(prev.doc, input, { source });
    const refusal = options.guard?.(result.doc, prev.doc, source);
    if (refusal) throw new VNError('VALIDATION_FAILED', refusal);
    let entry: HistoryEntry = { label: edit.label ?? lab('edit'), source, forward: result.forward, inverse: result.inverse, at: now(), coalesceKey: edit.coalesceKey };
    if (result.forward.every((op) => op.op === 'test')) return entry;
    const top = prev.undoStack[prev.undoStack.length - 1];
    let undoStack = [...prev.undoStack];
    if (top && edit.coalesceKey && top.coalesceKey === edit.coalesceKey && entry.at - top.at <= coalesceWindow) {
      entry = { ...top, forward: [...top.forward, ...entry.forward], inverse: [...entry.inverse, ...top.inverse], at: entry.at };
      undoStack.pop();
    }
    undoStack.push(entry);
    if (undoStack.length > maxHistory) undoStack = undoStack.slice(undoStack.length - maxHistory);
    commit({ doc: result.doc, undoStack, redoStack: [] });
    return entry;
  };

  const undo = (): HistoryEntry | null => {
    const { doc, undoStack, redoStack } = store.getState();
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return null;
    const result = applyPatch(doc, entry.inverse);
    commit({ doc: result.doc, undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, entry] });
    return entry;
  };

  const redo = (): HistoryEntry | null => {
    const { doc, undoStack, redoStack } = store.getState();
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return null;
    const result = applyPatch(doc, entry.forward);
    commit({ doc: result.doc, undoStack: [...undoStack, entry], redoStack: redoStack.slice(0, -1) });
    return entry;
  };

  return Object.assign(store, {
    applyEdit,
    run<A>(command: Command<A>, ...args: A extends void ? [] : [A]): HistoryEntry {
      const arg = args[0] as A;
      const label = typeof command.label === 'function' ? command.label(arg) : command.label;
      return applyEdit(command.build(store.getState().doc, arg), { label, autoTest: true });
    },
    undo,
    redo,
    canUndo: () => store.getState().undoStack.length > 0,
    canRedo: () => store.getState().redoStack.length > 0,
    getDocument(pointer = '', source: EditSource = 'studio') {
      if (source === 'plugin') {
        const seg = parsePointer(pointer);
        if (seg.length >= SIGNING.length && SIGNING.every((x, i) => seg[i] === x)) throw new VNError('FORBIDDEN_PATH', `${pointer}: este trecho não é exposto a plugins.`);
      }
      const value = getValue(store.getState().doc, pointer);
      if (value === undefined) throw new VNError('NOT_FOUND', `${pointer || '/'}: caminho não existe.`);
      return source === 'plugin' ? redact(pointer, value) : structuredClone(value);
    },
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      await save();
      if (inFlight) await inFlight;
    },
    async resolveConflict(keep: 'studio' | 'disk') {
      const current = pendingConflict;
      if (!current) return null;
      const lost: Iterable<readonly [string, string]> = keep === 'studio' ? current.changes.map((c) => [c.rel, c.text] as const) : planSave(store.getState().doc, cloneDiskState(disk)).writes;
      const dir = await backupConflict(fs, root, keep === 'studio' ? 'disk' : 'studio', lost, now());
      pendingConflict = null;
      if (keep === 'disk') {
        savedRevision = store.getState().revision;
        store.setState({ saveStatus: 'saved', saveError: null, conflict: null });
        return dir;
      }
      for (const c of current.changes) disk.savedTexts.set(c.rel, c.text);
      store.setState({ saveStatus: 'dirty', saveError: null, conflict: null });
      await save();
      return dir;
    },
    replaceDocument(doc: LogicalDocument, nextDisk: DiskState) {
      disk = nextDisk;
      pendingConflict = null;
      store.setState((s) => ({ doc, undoStack: [], redoStack: [], revision: s.revision + 1, saveStatus: 'saved', saveError: null, conflict: null }));
      savedRevision = store.getState().revision;
    },
    async dispose() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      await save();
      // fechou sem responder: a versão do disco fica, e a do Studio não some
      if (pendingConflict) await backupConflict(fs, root, 'studio', planSave(store.getState().doc, cloneDiskState(disk)).writes, now()).catch(() => undefined);
      disposed = true;
    },
  } satisfies Omit<DocumentStore, keyof StoreApi<DocumentState>>);
}
