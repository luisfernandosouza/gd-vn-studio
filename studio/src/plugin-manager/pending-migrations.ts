/**
 * Atualizações de MAJOR cuja config ainda precisa passar pelo `migrateConfig` da Editor Extension (Plugin SDK
 * §10.5). Ficam em `.vnstudio/` do projeto: o Plugin Manager anota e a doca de extensões apaga depois que a
 * migração dá certo, mesmo que o Studio tenha sido fechado no meio.
 */
import { joinPath, type ProjectFs } from '../project-manager/fs';

const file = (root: string): string => joinPath(root, '.vnstudio', 'pending-migrations.json');

export async function readPendingMigrations(fs: ProjectFs, root: string): Promise<Record<string, string>> {
  if (!(await fs.exists(file(root)))) return {};
  try {
    return JSON.parse(await fs.readText(file(root))) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Ler, alterar e gravar em fila, por projeto: dois plugins que terminam juntos não se desfazem. */
const queues = new Map<string, Promise<unknown>>();

function update(fs: ProjectFs, root: string, change: (all: Record<string, string>) => void): Promise<void> {
  const run = (queues.get(root) ?? Promise.resolve()).then(async () => {
    const all = await readPendingMigrations(fs, root);
    change(all);
    await fs.writeText(file(root), `${JSON.stringify(all, null, 2)}\n`);
  });
  queues.set(root, run.catch(() => undefined));
  return run;
}

/** A versão anotada primeiro vale: é a que gravou a config que ainda está no projeto. */
export const addPendingMigration = (fs: ProjectFs, root: string, id: string, from: string): Promise<void> =>
  update(fs, root, (all) => void (all[id] ??= from));

export const removePendingMigration = (fs: ProjectFs, root: string, id: string): Promise<void> =>
  update(fs, root, (all) => void delete all[id]);
