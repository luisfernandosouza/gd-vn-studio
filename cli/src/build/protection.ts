/**
 * Proteção do conteúdo (Build System §8, tarefa M5-10): chave de saves por projeto, impressão digital
 * `save_key_id` e checagem do B017; `CONTENT_KEY` por build; pré-requisitos da criptografia do PCK (§8.4).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { hex, sha256 } from '../bundle/hash.js';
import { vaultAccount, VaultUnavailableError, type SecretVault } from './vault.js';

/** Variável de ambiente com a chave de saves em base64, para a CI (BS §8.1, §11). */
export const SAVE_KEY_ENV = 'VNSTUDIO_SAVE_KEY';
/** Chave de criptografia do PCK em hexadecimal (64 caracteres, 32 bytes), para a CI (BS §8.4). */
export const PCK_KEY_ENV = 'VNSTUDIO_PCK_KEY';
export const SAVE_KEY_SIZE = 32;

export class ProtectionError extends Error {
  constructor(
    readonly code: 'B012' | 'B017',
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'ProtectionError';
  }
}

/** 8 primeiros caracteres hex do SHA-256 da chave (BS §8.1). Não é segredo. */
export function saveKeyFingerprint(key: Uint8Array): string {
  return hex(sha256(key)).slice(0, 8);
}

export interface ResolveSaveKeyOptions {
  projectId: string;
  /** `build.protection.save_key_id` do `project.json`, se já houve build de release. */
  saveKeyId?: string | undefined;
  /** `--new-save-key`: gera chave nova mesmo com `save_key_id`. */
  newSaveKey?: boolean;
  env?: NodeJS.ProcessEnv;
  vault: SecretVault;
}

export interface ResolvedSaveKey {
  key: Uint8Array;
  keyId: string;
  source: 'env' | 'vault' | 'generated';
  /** O `save_key_id` do projeto precisa ser (re)gravado: não existia ou a chave é nova. */
  updateProjectKeyId: boolean;
}

function decodeKey(b64: string): Uint8Array | undefined {
  const raw = new Uint8Array(Buffer.from(b64.trim(), 'base64'));
  return raw.length === SAVE_KEY_SIZE ? raw : undefined;
}

/** Texto do B017 quando o cofre não existe: o autor não perdeu chave nenhuma, falta o programa do cofre. */
function vaultUnavailableMessage(e: VaultUnavailableError): string {
  return (
    `cofre do sistema indisponível: o programa ${e.tool} não está instalado, então não dá para guardar a chave de saves. ` +
    `No Linux, instale o pacote libsecret-tools (por exemplo, sudo apt install libsecret-tools) e tente de novo, ou defina ${SAVE_KEY_ENV} (base64 de ${SAVE_KEY_SIZE} bytes).`
  );
}

const IMPORT_HELP = 'Importe a chave (Preferências do projeto → Importar chave de saves) ou, na CI, defina ' + SAVE_KEY_ENV + '.';

/**
 * Resolve a chave de saves de um build de release (BS §3.1 passo 4, §8.1):
 * 1. com `save_key_id`, a chave do ambiente ou do cofre precisa existir e ter a mesma impressão digital;
 *    senão B017 e o build para. Nunca gera chave por conta própria aqui;
 * 2. sem `save_key_id`, usa a chave disponível ou gera uma e guarda no cofre;
 * 3. `newSaveKey` gera e guarda uma chave nova, e o chamador atualiza o `save_key_id`.
 */
export async function resolveSaveKey(o: ResolveSaveKeyOptions): Promise<ResolvedSaveKey> {
  const env = o.env ?? process.env;
  const account = vaultAccount(o.projectId, 'save-key');

  if (o.newSaveKey) {
    const key = new Uint8Array(randomBytes(SAVE_KEY_SIZE));
    try {
      await o.vault.set(account, Buffer.from(key).toString('base64'));
    } catch (e) {
      if (e instanceof VaultUnavailableError) throw new ProtectionError('B017', vaultUnavailableMessage(e));
      throw new ProtectionError('B017', `não consegui guardar a chave nova no cofre do sistema (${(e as Error).message}).`);
    }
    return { key, keyId: saveKeyFingerprint(key), source: 'generated', updateProjectKeyId: true };
  }

  let key: Uint8Array | undefined;
  let source: 'env' | 'vault' = 'env';
  const fromEnv = env[SAVE_KEY_ENV]?.trim();
  if (fromEnv) {
    key = decodeKey(fromEnv);
    if (!key) throw new ProtectionError('B017', `${SAVE_KEY_ENV} não é uma chave de ${SAVE_KEY_SIZE} bytes em base64.`);
  } else {
    const stored = await o.vault.get(account);
    if (stored) {
      key = decodeKey(stored);
      source = 'vault';
      if (!key) throw new ProtectionError('B017', `a chave guardada no cofre (${account}) está corrompida. ${IMPORT_HELP}`);
    }
  }

  if (o.saveKeyId) {
    if (!key) {
      throw new ProtectionError(
        'B017',
        `A chave de saves deste projeto (${o.saveKeyId}) não está neste computador. ${IMPORT_HELP} Para descartar os saves atuais dos jogadores, use --new-save-key.`,
      );
    }
    const id = saveKeyFingerprint(key);
    if (id !== o.saveKeyId) {
      throw new ProtectionError(
        'B017',
        `A chave de saves disponível (${id}) não é a do projeto (${o.saveKeyId}). ${IMPORT_HELP} Para descartar os saves atuais dos jogadores, use --new-save-key.`,
      );
    }
    return { key, keyId: id, source, updateProjectKeyId: false };
  }

  if (key) return { key, keyId: saveKeyFingerprint(key), source, updateProjectKeyId: true };

  const fresh = new Uint8Array(randomBytes(SAVE_KEY_SIZE));
  try {
    await o.vault.set(account, Buffer.from(fresh).toString('base64'));
  } catch (e) {
    if (e instanceof VaultUnavailableError) throw new ProtectionError('B017', vaultUnavailableMessage(e));
    throw new ProtectionError(
      'B017',
      `não há chave de saves e não consegui guardar uma nova no cofre do sistema (${(e as Error).message}). Defina ${SAVE_KEY_ENV} (base64 de ${SAVE_KEY_SIZE} bytes).`,
    );
  }
  return { key: fresh, keyId: saveKeyFingerprint(fresh), source: 'generated', updateProjectKeyId: true };
}

export interface PckEncryption {
  templatesDir: string;
  /** 32 bytes em hexadecimal, para o preset (`encryption/encryption_key`). */
  key: string;
}

/**
 * `build.protection.encrypt_pck` (BS §8.4): exige templates compilados com a chave e a própria chave.
 * Sem eles, B012 com a explicação.
 */
export async function resolvePckEncryption(o: {
  projectId: string;
  templatesDir?: string | undefined;
  env?: NodeJS.ProcessEnv;
  vault: SecretVault;
}): Promise<PckEncryption> {
  if (!o.templatesDir || !existsSync(o.templatesDir) || !statSync(o.templatesDir).isDirectory()) {
    throw new ProtectionError(
      'B012',
      'a criptografia do PCK (build.protection.encrypt_pck) precisa de templates de exportação compilados com a chave. ' +
        'Compile-os pelo guia docs/guias/templates-com-criptografia.md e aponte a pasta com --pck-templates, ou desligue a opção.',
    );
  }
  const raw = (o.env ?? process.env)[PCK_KEY_ENV]?.trim() || (await o.vault.get(vaultAccount(o.projectId, 'pck-key')));
  if (!raw || !/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new ProtectionError(
      'B012',
      `falta a chave de criptografia do PCK (64 caracteres hex) no cofre (${vaultAccount(o.projectId, 'pck-key')}) ou em ${PCK_KEY_ENV}. É a mesma usada para compilar os templates.`,
    );
  }
  return { templatesDir: o.templatesDir, key: raw.toLowerCase() };
}
