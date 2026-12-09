import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { saveKeyFingerprint } from './protection.js';
import { decryptSaveKey, encryptSaveKey, exportSaveKey, importSaveKey, parseVnKey, saveKeyAvailable, VnKeyError } from './savekey.js';
import { runSaveKey } from './savekey-cli.js';
import { memoryVault } from './vault.js';

const key = new Uint8Array(32).map((_, i) => i * 7 + 1);
const b64 = Buffer.from(key).toString('base64');

describe('.vnkey', () => {
  it('cifra e decifra com a senha certa', async () => {
    const f = await encryptSaveKey('verao', key, 'senha-forte-1');
    expect(f.key_id).toBe(saveKeyFingerprint(key));
    expect(JSON.stringify(f)).not.toContain(b64);
    expect([...(await decryptSaveKey(parseVnKey(JSON.stringify(f)), 'senha-forte-1'))]).toEqual([...key]);
  });
  it('recusa senha errada, senha curta e cabeçalho alterado', async () => {
    const f = await encryptSaveKey('verao', key, 'senha-forte-1');
    await expect(decryptSaveKey(f, 'outra-senha-x')).rejects.toMatchObject({ code: 'senha-errada' });
    await expect(encryptSaveKey('verao', key, 'curta')).rejects.toMatchObject({ code: 'senha-curta' });
    await expect(decryptSaveKey({ ...f, project_id: 'outro' }, 'senha-forte-1')).rejects.toMatchObject({ code: 'senha-errada' });
  });
  it('recusa arquivo que não é .vnkey', () => {
    expect(() => parseVnKey('{')).toThrow(VnKeyError);
    expect(() => parseVnKey('{"format":"x"}')).toThrow(VnKeyError);
  });
  it('exporta do cofre e importa em outro, conferindo o projeto', async () => {
    const a = memoryVault({ 'verao/save-key': b64 });
    const file = JSON.stringify(await exportSaveKey(a, 'verao', 'senha-forte-1'));
    const b = memoryVault();
    expect(await saveKeyAvailable(b, 'verao')).toBe(false);
    await expect(importSaveKey(b, file, 'senha-forte-1', 'inverno')).rejects.toMatchObject({ code: 'outro-projeto' });
    expect(await importSaveKey(b, file, 'senha-forte-1', 'verao')).toEqual({ projectId: 'verao', keyId: saveKeyFingerprint(key) });
    expect(b.entries['verao/save-key']).toBe(b64);
    expect(await saveKeyAvailable(b, 'verao', saveKeyFingerprint(key))).toBe(true);
    expect(await saveKeyAvailable(b, 'verao', 'deadbeef')).toBe(false);
  });
  it('exportar sem chave no cofre avisa', async () => {
    await expect(exportSaveKey(memoryVault(), 'verao', 'senha-forte-1')).rejects.toMatchObject({ code: 'sem-chave' });
  });
  it('a CLI faz o caminho de ida e volta', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vnkey-'));
    writeFileSync(join(dir, 'project.json'), JSON.stringify({ id: 'verao', build: { protection: { save_key_id: saveKeyFingerprint(key) } } }));
    const env = { VNSTUDIO_KEY_PASSWORD: 'senha-forte-1' };
    const a = memoryVault({ 'verao/save-key': b64 });
    expect(await runSaveKey(['export', dir, '--out', join(dir, 'k.vnkey')], a, env)).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'k.vnkey'), 'utf8')).project_id).toBe('verao');
    const b = memoryVault();
    expect(await runSaveKey(['status', dir], b, env)).toBe(1);
    expect(await runSaveKey(['import', join(dir, 'k.vnkey'), '--project', dir], b, { VNSTUDIO_KEY_PASSWORD: 'errada-errada' })).toBe(1);
    expect(await runSaveKey(['import', join(dir, 'k.vnkey'), '--project', dir], b, env)).toBe(0);
    expect(await runSaveKey(['status', dir], b, env)).toBe(0);
    expect(await runSaveKey(['bogus'], b, env)).toBe(2);
  });
});
