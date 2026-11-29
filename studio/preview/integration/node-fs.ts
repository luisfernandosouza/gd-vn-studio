/** `ProjectFs` sobre o disco, para o teste de integração do Preview real (o app usa `tauri-fs.ts`). */
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DirEntry, ProjectFs } from '../../src/project-manager/fs';

export class NodeFs implements ProjectFs {
  readText(path: string): Promise<string> {
    return readFile(path, 'utf8');
  }
  async writeText(path: string, contents: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    await writeFile(tmp, contents, 'utf8');
    await rename(tmp, path);
  }
  async exists(path: string): Promise<boolean> {
    return stat(path).then(() => true, () => false);
  }
  async createDir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }
  async readDir(path: string): Promise<DirEntry[]> {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, isDir: e.isDirectory() })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }
  async removeFile(path: string): Promise<void> {
    await rm(path, { force: true });
  }
  async copyFile(from: string, to: string): Promise<void> {
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
}
