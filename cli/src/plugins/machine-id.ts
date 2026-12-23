import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** `~/.vnstudio/machine-id`: identifica esta máquina nas confirmações de plugin. Criado no primeiro uso. */
export async function machineId(home: string = homedir()): Promise<string> {
  const file = join(home, '.vnstudio', 'machine-id');
  const read = async () => (await readFile(file, 'utf8').catch(() => '')).trim();
  const found = await read();
  if (found) return found;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${randomBytes(16).toString('hex')}\n`, { flag: 'wx' }).catch(() => undefined);
  return read();
}
