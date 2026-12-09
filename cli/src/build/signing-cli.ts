/**
 * `vnstudio sign-profile set|list|remove`: perfis de assinatura de código por máquina (BS §3 passo 9, Req §7.1).
 * Os campos secretos ficam no cofre do sistema (`signing/<nome>`); o índice `~/.vnstudio/signing-profiles.json`
 * guarda só o nome e a plataforma, para a tela de Preferências listar sem abrir o cofre.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readSigningProfile, signingAccount, writeSigningProfile, type SigningProfile } from './signing.js';
import { systemVault, type SecretVault } from './vault.js';

export const SIGN_PASSWORD_ENV = 'VNSTUDIO_SIGN_PASSWORD';
export const SIGN_NOTARY_PASSWORD_ENV = 'VNSTUDIO_SIGN_NOTARY_PASSWORD';
export const defaultProfileIndex = (): string => join(homedir(), '.vnstudio', 'signing-profiles.json');

export const SIGN_PROFILE_USAGE = `uso:
  vnstudio sign-profile set <nome> --platform windows --cert <arquivo.pfx> [--timestamp-url <url>]
  vnstudio sign-profile set <nome> --platform macos --identity <identidade-do-codesign> [--apple-id <id> --team-id <time>]
  vnstudio sign-profile list [--json]
  vnstudio sign-profile remove <nome>

O perfil vai para o cofre do sistema; o projeto guarda só o nome (build.signing.windows / build.signing.macos).
Senhas: ${SIGN_PASSWORD_ENV} (senha do .pfx) e ${SIGN_NOTARY_PASSWORD_ENV} (senha de app da notarização), nunca na linha de comando.
Sai com 0 em sucesso, 1 em erro, 2 em uso incorreto.`;

export interface ProfileIndexEntry {
  platform: 'windows' | 'macos';
  /** Campos que o perfil tem, sem os valores. */
  has: string[];
}
type Index = Record<string, ProfileIndexEntry>;

async function readIndex(file: string): Promise<Index> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Index;
  } catch {
    return {};
  }
}
async function writeIndex(file: string, index: Index): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(index, null, 2) + '\n');
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;

export async function runSignProfile(args: string[], vault: SecretVault = systemVault, env: NodeJS.ProcessEnv = process.env, indexFile = defaultProfileIndex()): Promise<number> {
  const [sub, name, ...rest] = args;
  const opt = (flag: string, from: string[] = rest): string | undefined => {
    const i = from.indexOf(flag);
    return i >= 0 ? from[i + 1] : undefined;
  };
  try {
    if (sub === 'set' && name) {
      if (!NAME.test(name)) throw new Error('nome de perfil inválido (letras, números, espaço, ponto, hífen e sublinhado; até 64 caracteres)');
      const platform = opt('--platform');
      if (platform !== 'windows' && platform !== 'macos') throw new Error('--platform precisa ser windows ou macos');
      const profile: SigningProfile = {};
      const set = <K extends keyof SigningProfile>(k: K, v: string | undefined) => void (v && (profile[k] = v as SigningProfile[K]));
      if (platform === 'windows') {
        set('cert', opt('--cert'));
        set('password', env[SIGN_PASSWORD_ENV]);
        set('timestamp_url', opt('--timestamp-url'));
        if (!profile.cert) throw new Error('falta --cert <arquivo.pfx>');
      } else {
        set('identity', opt('--identity'));
        set('apple_id', opt('--apple-id'));
        set('team_id', opt('--team-id'));
        set('notary_password', env[SIGN_NOTARY_PASSWORD_ENV]);
        if (!profile.identity) throw new Error('falta --identity');
        if (!!profile.apple_id !== !!profile.team_id || (!!profile.apple_id && !profile.notary_password)) {
          throw new Error(`a notarização precisa de --apple-id, --team-id e ${SIGN_NOTARY_PASSWORD_ENV} juntos`);
        }
      }
      await writeSigningProfile(vault, name, profile);
      const index = await readIndex(indexFile);
      index[name] = { platform, has: Object.keys(profile).sort() };
      await writeIndex(indexFile, index);
      console.error(`Perfil "${name}" (${platform}) guardado no cofre.`);
      return 0;
    }
    if (sub === 'list') {
      const index = await readIndex(indexFile);
      if (args.includes('--json')) console.log(JSON.stringify(index));
      else for (const [n, e] of Object.entries(index)) console.log(`${n}\t${e.platform}`);
      return 0;
    }
    if (sub === 'remove' && name) {
      await vault.delete(signingAccount(name));
      const index = await readIndex(indexFile);
      delete index[name];
      await writeIndex(indexFile, index);
      console.error(`Perfil "${name}" removido.`);
      return 0;
    }
    if (sub === 'show' && name) {
      const p = await readSigningProfile(vault, name);
      console.log(JSON.stringify(p ? Object.fromEntries(Object.keys(p).map((k) => [k, true])) : null));
      return p ? 0 : 1;
    }
  } catch (e) {
    console.error(`erro: ${(e as Error).message}`);
    return 1;
  }
  console.error(SIGN_PROFILE_USAGE);
  return 2;
}
