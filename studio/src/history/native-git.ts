import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ProjectFs } from '../project-manager/fs';
import { joinPath } from '../project-manager/fs';
import { createGitClient, type GitClient, type GitResult } from './git';

/** O Git do app: o comando nativo `git_run` (`src-tauri/src/git.rs`). Fora do Tauri não há Git: `null`. */
export function nativeGit(fs: ProjectFs, root: string): GitClient | null {
  if (!isTauri()) return null;
  const run = (args: string[]) => invoke<GitResult>('git_run', { cwd: root, args });
  return createGitClient(run, async (path) => {
    const full = joinPath(root, path);
    return (await fs.exists(full)) ? fs.readText(full) : null;
  });
}
