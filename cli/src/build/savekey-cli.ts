/** `vnstudio save-key export|import|status`: leva a chave de saves entre máquinas (Build System §8.1). */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exportSaveKey, importSaveKey, saveKeyAvailable, VnKeyError } from './savekey.js';
import { systemVault, type SecretVault } from './vault.js';

export const KEY_PASSWORD_ENV = 'VNSTUDIO_KEY_PASSWORD';

export const SAVE_KEY_USAGE = `uso:
  vnstudio save-key export <pasta-do-projeto> --out <arquivo.vnkey>
  vnstudio save-key import <arquivo.vnkey> [--project <pasta-do-projeto>]
  vnstudio save-key status <pasta-do-projeto> [--json]

A senha do .vnkey vem de ${KEY_PASSWORD_ENV} (mínimo de 8 caracteres) ou da primeira linha da entrada padrão com --password-stdin.
O export lê a chave do cofre do sistema (vnstudio/<project_id>/save-key); o import grava nele.
Sai com 0 em sucesso, 1 em erro de arquivo, senha ou chave ausente, 2 em uso incorreto.`;

const readProject = (dir: string): { id: string; saveKeyId?: string } => {
  const p = JSON.parse(readFileSync(join(resolve(dir), 'project.json'), 'utf8')) as { id: string; build?: { protection?: { save_key_id?: string } } };
  const keyId = p.build?.protection?.save_key_id;
  return { id: String(p.id), ...(keyId ? { saveKeyId: keyId } : {}) };
};

async function password(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  if (args.includes('--password-stdin')) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
  }
  return env[KEY_PASSWORD_ENV] ?? '';
}

export async function runSaveKey(args: string[], vault: SecretVault = systemVault, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const [sub, target, ...rest] = args;
  const opt = (name: string): string | undefined => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  try {
    if (sub === 'export' && target) {
      const out = opt('--out');
      if (!out) throw new VnKeyError('arquivo-invalido', 'Falta --out <arquivo.vnkey>.');
      const file = await exportSaveKey(vault, readProject(target).id, await password(rest, env));
      writeFileSync(resolve(out), JSON.stringify(file, null, 2) + '\n', { mode: 0o600 });
      console.error(`Chave ${file.key_id} exportada para ${out}.`);
      return 0;
    }
    if (sub === 'import' && target) {
      const projectDir = opt('--project');
      const r = await importSaveKey(vault, readFileSync(resolve(target), 'utf8'), await password(rest, env), projectDir ? readProject(projectDir).id : undefined);
      console.error(`Chave ${r.keyId} do projeto ${r.projectId} importada para o cofre.`);
      return 0;
    }
    if (sub === 'status' && target) {
      const p = readProject(target);
      const available = await saveKeyAvailable(vault, p.id, p.saveKeyId);
      if (rest.includes('--json')) console.log(JSON.stringify({ project_id: p.id, save_key_id: p.saveKeyId ?? null, available }));
      else console.log(available ? 'chave disponível' : 'chave ausente');
      return available ? 0 : 1;
    }
  } catch (e) {
    if (e instanceof VnKeyError) {
      console.error(`erro: ${e.message}`);
      return 1;
    }
    console.error(`erro: ${(e as Error).message}`);
    return 1;
  }
  console.error(SAVE_KEY_USAGE);
  return 2;
}
