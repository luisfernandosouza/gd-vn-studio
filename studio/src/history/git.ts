/**
 * Git opcional (Req §8): se o projeto estiver num repositório, os pontos nomeados viram commits e o Studio
 * oferece "Enviar" e "Receber" com resolução de conflitos **por entidade** (cada cena, personagem… é um
 * arquivo, então o conflito do Git já é por entidade). Quem não usa Git nunca vê Git: `isRepo()` falso
 * esconde tudo.
 *
 * O Git é o `git` do sistema, chamado pelo comando nativo `git_run` (`src-tauri/src/git.rs`); nos testes,
 * `GitRun` aponta para o `git` de uma pasta temporária.
 */
export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}
/** Roda `git <args>` dentro da pasta do projeto. */
export type GitRun = (args: string[]) => Promise<GitResult>;

export type ReceiveResult =
  | { status: 'up-to-date' }
  | { status: 'merged' }
  | { status: 'conflicts'; conflicts: EntityConflict[] };

export type Side = 'mine' | 'theirs';

export interface EntityConflict {
  /** Caminho relativo à raiz do repositório. */
  path: string;
  kind: 'scene' | 'character' | 'chapter' | 'screen' | 'set' | 'translation' | 'project' | 'other';
  /** Título legível ("Praia", "Alice") ou o caminho, se o arquivo não for lido. */
  label: string;
}

export class GitError extends Error {
  constructor(
    message: string,
    readonly result?: GitResult,
  ) {
    super(message);
    this.name = 'GitError';
  }
}

export interface GitClient {
  isRepo(): Promise<boolean>;
  hasUpstream(): Promise<boolean>;
  /** Grava as mudanças do projeto num commit (nome do ponto como mensagem). `null` se não havia nada a gravar. */
  commit(message: string): Promise<string | null>;
  push(): Promise<void>;
  receive(): Promise<ReceiveResult>;
  /** Conflitos de um "Receber" que ficou pela metade. */
  pendingConflicts(): Promise<EntityConflict[]>;
  /** Escolhe um lado para uma entidade em conflito. */
  resolve(path: string, side: Side): Promise<void>;
  /** Termina o "Receber" depois de todos os conflitos resolvidos. */
  finishReceive(message?: string): Promise<void>;
  abortReceive(): Promise<void>;
}

const KIND_BY_DIR: Record<string, EntityConflict['kind']> = {
  scenes: 'scene',
  characters: 'character',
  chapters: 'chapter',
  ui: 'screen',
  sets: 'set',
  locales: 'translation',
};

function classify(path: string): EntityConflict['kind'] {
  const head = path.split('/')[0] ?? '';
  if (KIND_BY_DIR[head]) return KIND_BY_DIR[head]!;
  return /^(project|variables|assets|plugins|plugin-lock|theme)\.json$/.test(path) ? 'project' : 'other';
}

/** O nome que o autor reconhece: `title` (cena, capítulo), `name`/`key` (personagem) ou o caminho. */
export function describeConflict(path: string, text: string | null): EntityConflict {
  let label = path;
  if (text) {
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      const pick = [data.title, data.name, data.key].find((v) => typeof v === 'string' && v.trim() !== '');
      if (typeof pick === 'string') label = pick;
    } catch {
      // com marcas de conflito o JSON não lê: fica o caminho
    }
  }
  return { path, kind: classify(path), label };
}

export function createGitClient(run: GitRun, readFile: (path: string) => Promise<string | null>): GitClient {
  const ok = async (args: string[]): Promise<GitResult> => {
    const result = await run(args);
    if (result.code !== 0) throw new GitError(`git ${args[0]}: ${(result.stderr || result.stdout).trim()}`, result);
    return result;
  };
  const merging = async () => (await run(['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).code === 0;

  const pendingConflicts = async (): Promise<EntityConflict[]> => {
    const out = await ok(['diff', '--name-only', '--relative', '--diff-filter=U']);
    const paths = out.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
    return Promise.all(
      paths.map(async (p) => {
        // a versão do autor (estágio 2) tem o JSON inteiro; o arquivo no disco tem as marcas de conflito
        const ours = await run(['show', `:2:./${p}`]);
        return describeConflict(p, ours.code === 0 ? ours.stdout : await readFile(p).catch(() => null));
      }),
    );
  };

  const dirty = async () => (await ok(['status', '--porcelain'])).stdout.trim() !== '';

  const commit = async (message: string): Promise<string | null> => {
    await ok(['add', '-A', '.']);
    if (!(await dirty())) return null;
    await ok(['commit', '-m', message]);
    return (await ok(['rev-parse', 'HEAD'])).stdout.trim();
  };

  return {
    async isRepo() {
      const r = await run(['rev-parse', '--is-inside-work-tree']).catch(() => null);
      return r?.code === 0 && r.stdout.trim() === 'true';
    },
    async hasUpstream() {
      return (await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).code === 0;
    },
    commit,
    async push() {
      const upstream = (await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).code === 0;
      if (upstream) await ok(['push']);
      else await ok(['push', '-u', 'origin', 'HEAD']);
    },
    async receive() {
      if (await merging()) return { status: 'conflicts', conflicts: await pendingConflicts() };
      await commit('Studio: alterações locais antes de receber');
      await ok(['fetch']);
      const r = await run(['merge', '--no-commit', '--no-ff', '@{u}']);
      if (r.code !== 0) {
        const conflicts = await pendingConflicts();
        if (conflicts.length === 0) {
          await run(['merge', '--abort']);
          throw new GitError(`git merge: ${(r.stderr || r.stdout).trim()}`, r);
        }
        return { status: 'conflicts', conflicts };
      }
      if (await merging()) {
        await ok(['commit', '--no-edit']);
        return { status: 'merged' };
      }
      return { status: 'up-to-date' };
    },
    pendingConflicts,
    async resolve(path, side) {
      // Durante um merge, "ours" é a versão do autor (HEAD) e "theirs" a recebida.
      const flag = side === 'mine' ? '--ours' : '--theirs';
      const checkout = await run(['checkout', flag, '--', path]);
      if (checkout.code === 0) await ok(['add', '--', path]);
      else await ok(['rm', '--quiet', '--', path]); // o lado escolhido apagou a entidade
    },
    async finishReceive(message = 'Studio: receber alterações') {
      if ((await pendingConflicts()).length > 0) throw new GitError('Ainda há conflitos sem resolver.');
      if (await merging()) await ok(['commit', '-m', message]);
    },
    async abortReceive() {
      if (await merging()) await ok(['merge', '--abort']);
    },
  };
}

/** Ponto nomeado → commit, quando o projeto está num repositório. `null` fora do Git ou sem mudanças. */
export async function commitNamedPoint(git: GitClient, name: string): Promise<string | null> {
  if (!(await git.isRepo())) return null;
  return git.commit(name);
}
