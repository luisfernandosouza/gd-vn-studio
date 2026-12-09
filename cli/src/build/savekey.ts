/**
 * Arquivo `.vnkey`: a chave de saves do projeto cifrada com uma senha (Build System §8.1, schema `vnkey.schema.json`).
 * scrypt (N=2^17, r=8, p=1) deriva a chave de 32 bytes da senha; AES-256-GCM cifra a SAVE_KEY. Os metadados
 * (project_id e key_id) entram como dado autenticado: editar o cabeçalho invalida o arquivo.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { vaultAccount, type SecretVault } from './vault.js';
import { SAVE_KEY_SIZE, saveKeyFingerprint } from './protection.js';

export const VNKEY_FORMAT = 'vnstudio-save-key';
export const VNKEY_VERSION = 1;
const SCRYPT = { n: 131072, r: 8, p: 1 } as const;
const MIN_PASSWORD = 8;

export interface VnKeyFile {
  $schema?: string;
  format: typeof VNKEY_FORMAT;
  version: 1;
  project_id: string;
  key_id: string;
  kdf: { name: 'scrypt'; n: number; r: number; p: number; salt: string };
  cipher: { name: 'aes-256-gcm'; nonce: string; ciphertext: string; tag: string };
}

export class VnKeyError extends Error {
  constructor(
    readonly code: 'senha-curta' | 'senha-errada' | 'arquivo-invalido' | 'sem-chave' | 'outro-projeto',
    message: string,
  ) {
    super(message);
    this.name = 'VnKeyError';
  }
}

const aad = (projectId: string, keyId: string): Buffer => Buffer.from(`${VNKEY_FORMAT}:${VNKEY_VERSION}:${projectId}:${keyId}`, 'utf8');

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFC'), salt, 32, { N: n, r, p, maxmem: 256 * n * r + 64 * 1024 * 1024 }, (e, key) => (e ? reject(e) : resolve(key))),
  );
}

export async function encryptSaveKey(projectId: string, key: Uint8Array, password: string): Promise<VnKeyFile> {
  if ([...password].length < MIN_PASSWORD) throw new VnKeyError('senha-curta', `A senha precisa de pelo menos ${MIN_PASSWORD} caracteres.`);
  if (key.length !== SAVE_KEY_SIZE) throw new VnKeyError('arquivo-invalido', 'A chave de saves precisa ter 32 bytes.');
  const keyId = saveKeyFingerprint(key);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', await derive(password, salt, SCRYPT.n, SCRYPT.r, SCRYPT.p), nonce);
  cipher.setAAD(aad(projectId, keyId));
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  return {
    $schema: 'https://luisfernandosouza.github.io/gd-vn-studio/specs-v1.0.0/vnkey.schema.json',
    format: VNKEY_FORMAT,
    version: VNKEY_VERSION,
    project_id: projectId,
    key_id: keyId,
    kdf: { name: 'scrypt', ...SCRYPT, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', nonce: nonce.toString('base64'), ciphertext: ciphertext.toString('base64'), tag: cipher.getAuthTag().toString('base64') },
  };
}

/** Confere a forma do arquivo (o mesmo que o schema) e devolve-o tipado. */
export function parseVnKey(text: string): VnKeyFile {
  let v: any;
  try {
    v = JSON.parse(text);
  } catch {
    throw new VnKeyError('arquivo-invalido', 'Não é um arquivo .vnkey (JSON inválido).');
  }
  const b64 = (s: unknown, len: number): boolean => typeof s === 'string' && Buffer.from(s, 'base64').length === len;
  const ok =
    v?.format === VNKEY_FORMAT &&
    v.version === VNKEY_VERSION &&
    typeof v.project_id === 'string' &&
    /^[0-9a-f]{8}$/.test(v.key_id ?? '') &&
    v.kdf?.name === 'scrypt' &&
    Number.isInteger(v.kdf.n) && v.kdf.n >= 16384 && v.kdf.n <= 2 ** 22 && (v.kdf.n & (v.kdf.n - 1)) === 0 &&
    Number.isInteger(v.kdf.r) && v.kdf.r >= 1 && v.kdf.r <= 32 &&
    Number.isInteger(v.kdf.p) && v.kdf.p >= 1 && v.kdf.p <= 16 &&
    b64(v.kdf.salt, 16) &&
    v.cipher?.name === 'aes-256-gcm' &&
    b64(v.cipher.nonce, 12) &&
    b64(v.cipher.ciphertext, SAVE_KEY_SIZE) &&
    b64(v.cipher.tag, 16);
  if (!ok) throw new VnKeyError('arquivo-invalido', 'O arquivo não é um .vnkey válido (formato ou versão desconhecidos).');
  return v as VnKeyFile;
}

export async function decryptSaveKey(file: VnKeyFile, password: string): Promise<Uint8Array> {
  const k = await derive(password, Buffer.from(file.kdf.salt, 'base64'), file.kdf.n, file.kdf.r, file.kdf.p);
  const d = createDecipheriv('aes-256-gcm', k, Buffer.from(file.cipher.nonce, 'base64'));
  d.setAAD(aad(file.project_id, file.key_id));
  d.setAuthTag(Buffer.from(file.cipher.tag, 'base64'));
  let key: Buffer;
  try {
    key = Buffer.concat([d.update(Buffer.from(file.cipher.ciphertext, 'base64')), d.final()]);
  } catch {
    throw new VnKeyError('senha-errada', 'Senha errada ou arquivo alterado.');
  }
  if (saveKeyFingerprint(key) !== file.key_id) throw new VnKeyError('arquivo-invalido', 'A impressão digital do arquivo não confere com a chave.');
  return new Uint8Array(key);
}

/** Lê a chave do cofre do projeto, base64 de 32 bytes. */
async function vaultKey(vault: SecretVault, projectId: string): Promise<Uint8Array | undefined> {
  const stored = await vault.get(vaultAccount(projectId, 'save-key'));
  if (!stored) return undefined;
  const raw = new Uint8Array(Buffer.from(stored.trim(), 'base64'));
  return raw.length === SAVE_KEY_SIZE ? raw : undefined;
}

/** `true`/`false`: há no cofre uma chave com essa impressão digital (BS §8.1). */
export async function saveKeyAvailable(vault: SecretVault, projectId: string, keyId?: string): Promise<boolean> {
  const key = await vaultKey(vault, projectId);
  return !!key && (keyId === undefined || saveKeyFingerprint(key) === keyId);
}

export async function exportSaveKey(vault: SecretVault, projectId: string, password: string): Promise<VnKeyFile> {
  const key = await vaultKey(vault, projectId);
  if (!key) throw new VnKeyError('sem-chave', 'Este computador não tem a chave de saves do projeto. Faça um build de release primeiro, ou importe o .vnkey.');
  return encryptSaveKey(projectId, key, password);
}

/** Importa para o cofre. `expectedProjectId` impede colocar a chave de um projeto em outro. */
export async function importSaveKey(vault: SecretVault, text: string, password: string, expectedProjectId?: string): Promise<{ projectId: string; keyId: string }> {
  const file = parseVnKey(text);
  if (expectedProjectId && file.project_id !== expectedProjectId) {
    throw new VnKeyError('outro-projeto', `Este .vnkey é do projeto "${file.project_id}", não de "${expectedProjectId}".`);
  }
  const key = await decryptSaveKey(file, password);
  await vault.set(vaultAccount(file.project_id, 'save-key'), Buffer.from(key).toString('base64'));
  return { projectId: file.project_id, keyId: file.key_id };
}
