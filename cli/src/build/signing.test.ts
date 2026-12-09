import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeZip } from '../plugins/zip.js';
import type { ExportRunner } from './export.js';
import { signOutput, writeSigningProfile } from './signing.js';
import { runSignProfile } from './signing-cli.js';
import { memoryVault } from './vault.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'sign-'));
const fakeSigner = (calls: string[][]): ExportRunner => async ({ command, args }) => {
  calls.push([command, ...args]);
  if (command === 'osslsigncode') writeFileSync(args[args.indexOf('-out') + 1]!, 'assinado');
  if (command === 'xcrun' && args[0] === 'notarytool') return { code: 0, output: 'status: Accepted' };
  return { code: 0, output: '' };
};

describe('perfis de assinatura no cofre (BS §3 passo 9)', () => {
  it('Windows: o perfil nomeado em build.signing vem do cofre e as variáveis de ambiente sobrescrevem', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'G.exe'), 'original');
    const vault = memoryVault();
    await writeSigningProfile(vault, 'loja', { cert: '/c/loja.pfx', password: 'pw', timestamp_url: 'http://ts' });
    const calls: string[][] = [];
    expect(await signOutput('windows', dir, 'G', 'Jogo', { env: {}, run: fakeSigner(calls), profiles: { windows: 'loja' }, vault })).toEqual({ signed: true });
    expect(calls[0]).toEqual(expect.arrayContaining(['-pkcs12', '/c/loja.pfx', '-pass', 'pw', '-t', 'http://ts']));
    expect(readFileSync(join(dir, 'G.exe'), 'utf8')).toBe('assinado');

    writeFileSync(join(dir, 'G.exe'), 'original');
    await signOutput('windows', dir, 'G', 'Jogo', { env: { VNSTUDIO_SIGN_WINDOWS_CERT: '/ci.pfx' }, run: fakeSigner(calls), profiles: { windows: 'loja' }, vault });
    expect(calls[1]).toEqual(expect.arrayContaining(['/ci.pfx', '-pass', 'pw']));
  });

  it('perfil que falta no cofre: não assina e diz qual', async () => {
    const r = await signOutput('windows', tmp(), 'G', 'Jogo', { env: {}, profiles: { windows: 'sumiu' }, vault: memoryVault() });
    expect(r.signed).toBe(false);
    expect(r.message).toContain('"sumiu"');
  });

  it('macOS: assina, notariza e grampeia quando o perfil tem Apple ID, Team ID e senha', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'G.zip'), writeZip([{ path: 'G.app/Contents/MacOS/G', data: Buffer.from('x') }]));
    const vault = memoryVault();
    await writeSigningProfile(vault, 'mac', { identity: 'Developer ID', apple_id: 'a@b.c', team_id: 'TEAM', notary_password: 'app-pw' });
    const calls: string[][] = [];
    const r = await signOutput('macos', dir, 'G', 'Jogo', { env: {}, run: fakeSigner(calls), host: 'darwin', profiles: { macos: 'mac' }, vault });
    expect(r).toEqual({ signed: true, message: 'notarizado pela Apple' });
    const verbs = calls.map((c) => c.slice(0, 2).join(' '));
    expect(verbs).toEqual(['codesign --force', 'ditto -c', 'xcrun notarytool', 'xcrun stapler', 'ditto -c']);
    expect(calls[2]).toEqual(expect.arrayContaining(['--apple-id', 'a@b.c', '--team-id', 'TEAM']));
  });

  it('macOS sem dados de notarização só assina', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'G.zip'), writeZip([{ path: 'G.app/Contents/MacOS/G', data: Buffer.from('x') }]));
    const calls: string[][] = [];
    const r = await signOutput('macos', dir, 'G', 'Jogo', { env: { VNSTUDIO_SIGN_MACOS_IDENTITY: 'Dev' }, run: fakeSigner(calls), host: 'darwin' });
    expect(r).toEqual({ signed: true });
    expect(calls.map((c) => c[0])).toEqual(['codesign', 'ditto']);
  });

  it('vnstudio sign-profile guarda no cofre, lista sem segredos e remove', async () => {
    const dir = tmp();
    const index = join(dir, 'idx.json');
    const vault = memoryVault();
    expect(await runSignProfile(['set', 'loja', '--platform', 'windows', '--cert', '/c/l.pfx'], vault, { VNSTUDIO_SIGN_PASSWORD: 'segredo' }, index)).toBe(0);
    expect(JSON.parse(vault.entries['signing/loja']!)).toEqual({ cert: '/c/l.pfx', password: 'segredo' });
    expect(readFileSync(index, 'utf8')).not.toContain('segredo');
    expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual({ loja: { platform: 'windows', has: ['cert', 'password'] } });
    expect(await runSignProfile(['set', 'x', '--platform', 'macos', '--identity', 'I', '--apple-id', 'a@b.c'], vault, {}, index)).toBe(1);
    expect(await runSignProfile(['set', 'm', '--platform', 'windows'], vault, {}, index)).toBe(1);
    expect(await runSignProfile(['remove', 'loja'], vault, {}, index)).toBe(0);
    expect(existsSync(index) && JSON.parse(readFileSync(index, 'utf8'))).toEqual({});
    expect(vault.entries['signing/loja']).toBeUndefined();
    expect(await runSignProfile(['bogus'], vault, {}, index)).toBe(2);
  });
});
