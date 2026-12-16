import { describe, expect, it } from 'vitest';
import { ProtectionError, resolveSaveKey } from './protection.js';
import { memoryVault, VaultUnavailableError, type SecretVault } from './vault.js';

/** Cofre de uma máquina Linux sem `secret-tool` (#393). */
const vaultWithoutTool: SecretVault = {
  get: async () => undefined,
  set: async () => {
    throw new VaultUnavailableError('secret-tool');
  },
  delete: async () => undefined,
};

describe('B017 com o cofre indisponível (#393)', () => {
  it('sem chave e sem secret-tool, diz que falta o programa e como resolver, sem mandar importar chave', async () => {
    const err = await resolveSaveKey({ projectId: 'verao', vault: vaultWithoutTool, env: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProtectionError);
    const msg = (err as Error).message;
    expect(msg).toMatch(/^B017: cofre do sistema indisponível/);
    expect(msg).toContain('libsecret-tools');
    expect(msg).toContain('VNSTUDIO_SAVE_KEY');
    expect(msg).not.toContain('Importe');
  });

  it('com --new-save-key também', async () => {
    await expect(resolveSaveKey({ projectId: 'verao', vault: vaultWithoutTool, env: {}, newSaveKey: true })).rejects.toThrow(/cofre do sistema indisponível/);
  });

  it('com VNSTUDIO_SAVE_KEY não precisa do cofre', async () => {
    const env = { VNSTUDIO_SAVE_KEY: Buffer.alloc(32, 7).toString('base64') };
    const r = await resolveSaveKey({ projectId: 'verao', vault: vaultWithoutTool, env });
    expect(r.source).toBe('env');
  });

  it('cofre que falha por outro motivo mantém a mensagem genérica', async () => {
    const vault = { ...memoryVault(), set: async () => { throw new Error('recusado'); } };
    await expect(resolveSaveKey({ projectId: 'verao', vault, env: {} })).rejects.toThrow(/não consegui guardar uma nova no cofre do sistema \(recusado\)/);
  });
});
