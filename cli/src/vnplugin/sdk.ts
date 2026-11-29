import { cp, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coerce, satisfies } from 'semver';

/** Pasta do addon `vn_runtime_sdk/` no monorepo e, no pacote npm, a cópia gerada (spec 09 §1). */
const ADDON_REL = join('sdk', 'runtime', 'addons', 'vn_runtime_sdk');

/** Acha o addon do Runtime SDK: `--sdk`/`VNSTUDIO_SDK`, o monorepo ou a cópia `sdk-addon/` do pacote. */
export async function findSdkAddon(explicit?: string): Promise<string> {
  const given = explicit ?? process.env.VNSTUDIO_SDK;
  if (given) {
    if (await isAddon(given)) return given;
    throw new Error(`${given} não é o addon vn_runtime_sdk (falta vn_runtime_sdk.gd)`);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  for (let dir = here, i = 0; i < 7; i++, dir = dirname(dir)) {
    for (const cand of [join(dir, ADDON_REL), join(dir, 'sdk-addon')]) if (await isAddon(cand)) return cand;
  }
  throw new Error('não achei o addon vn_runtime_sdk; use --sdk <pasta> ou VNSTUDIO_SDK=<pasta>');
}

async function isAddon(dir: string): Promise<boolean> {
  return stat(join(dir, 'vn_runtime_sdk.gd')).then((s) => s.isFile()).catch(() => false);
}

/** `VERSION` de `vn_runtime_sdk.gd`; `undefined` se a pasta não tem o addon. */
export async function sdkVersion(addonDir: string): Promise<string | undefined> {
  const text = await readFile(join(addonDir, 'vn_runtime_sdk.gd'), 'utf8').catch(() => undefined);
  return text && /^const VERSION\s*:?=\s*"([^"]+)"/m.exec(text)?.[1];
}

/** A versão do SDK cabe na faixa `sdk.runtime` do manifesto? Pré-lançamentos contam pelo número base. */
export function sdkSatisfies(version: string, range: string): boolean {
  const base = coerce(version);
  return base ? satisfies(base, range) : false;
}

/** Copia o addon para `<projeto>/addons/vn_runtime_sdk/`, trocando o que havia. */
export async function installAddon(addonDir: string, projectDir: string): Promise<string> {
  const dest = join(projectDir, 'addons', 'vn_runtime_sdk');
  await rm(dest, { recursive: true, force: true });
  await cp(addonDir, dest, { recursive: true });
  return dest;
}
